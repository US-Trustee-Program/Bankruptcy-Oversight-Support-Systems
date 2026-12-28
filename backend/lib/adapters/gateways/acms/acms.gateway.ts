import * as mssql from 'mssql';
import {
  AcmsConsolidation,
  AcmsConsolidationMemberCase,
  AcmsPredicate,
} from '../../../use-cases/dataflows/migrate-consolidations';
import {
  AcmsGateway,
  AcmsActiveAppointment,
  AcmsCaseAppointmentRawRecord,
  ChangeDateMatch,
  AcmsTrusteeProfessionalRecord,
  AcmsTrusteeProfessionalDetailRecord,
  ACMS_RESERVED_PROF_CODE_FLOOR,
} from '../../../use-cases/gateways.types';
import { ApplicationContext } from '../../types/basic';
import { AbstractMssqlClient } from '../abstract-mssql-client';
import { getCamsError } from '../../../common-errors/error-utilities';
import { DbTableFieldSpec } from '../../types/database';
import { formatAcmsDate } from '../../../use-cases/dataflows/acms-case-appointment.helpers';

const MODULE_NAME = 'ACMS-GATEWAY';

const DEFAULT_ACMS_REQUEST_TIMEOUT_MS = 300000; // 5 minutes

/** ACMS read timeout in milliseconds from the raw env var value; defaults to 5 minutes. */
export function parseAcmsTimeoutMs(raw: string | undefined): number {
  if (!raw) return DEFAULT_ACMS_REQUEST_TIMEOUT_MS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(
      `[${MODULE_NAME}] Invalid ACMS_REQUEST_TIMEOUT_MS="${raw}", using default 300000ms (5 min)`,
    );
    return DEFAULT_ACMS_REQUEST_TIMEOUT_MS;
  }
  return parsed;
}

const ACMS_REQUEST_TIMEOUT_MS = parseAcmsTimeoutMs(process.env.ACMS_REQUEST_TIMEOUT_MS);

// CAMS's earliest cutover from the legacy systems, as an ACMS YYYYMMDD date. An appointment on a
// case the court closed before this date is out of scope.
const ACMS_EARLIEST_COURT_CLOSURE = 20180101;

// Row-inclusion filters shared by getCmmapAppointmentsRaw and getLatestCmmapChangeDateForRegion.
// Both queries must select the same rows: a date reported by the latest-change query has to
// match at least one row in the page query, or the region bookmark stalls. The fragment uses the
// aliases m (CMMAP), c (CMMDB), and p (CMMPR) and binds no parameters; each query adds its own.
// Only the court's closure decides scope. CLOSED_BY_UST_DATE is the trustee program's own file
// closure, which on a no-asset chapter 7 case comes while the court case is still open.
export const CMMAP_ROW_INCLUSION_FILTERS = `m.DELETE_CODE != 'D'
          AND m.PROF_CODE > 0
          AND m.PROF_CODE < ${ACMS_RESERVED_PROF_CODE_FLOOR}
          AND m.APPT_TYPE = 'TR'
          AND c.DELETE_CODE != 'D'
          AND p.DELETE_CODE != 'D'
          AND (c.CLOSED_BY_COURT_DATE = 0 OR c.CLOSED_BY_COURT_DATE >= ${ACMS_EARLIEST_COURT_CLOSURE})`;

// Selects the CMMAP rows that changed on @changeDate. ACMS leaves CDB_UPDATE_DATE at 0 on a row it
// created and never updated, which is how most rows, including every new appointment, are stored;
// such a row changed on its CDB_CREATE_DATE. Written as plain column comparisons (not an expression
// over the columns) so the predicate stays sargable. getLatestCmmapChangeDateForRegion reads the
// latest date with the same split, for the same reason as the inclusion filters above.
export const CMMAP_CHANGE_DATE_EQUALS =
  '(m.CDB_UPDATE_DATE = @changeDate OR (m.CDB_UPDATE_DATE = 0 AND m.CDB_CREATE_DATE = @changeDate))';

// Selects the CMMAP rows that changed on or before @changeDate, by the same split as
// CMMAP_CHANGE_DATE_EQUALS. A never-updated row whose CDB_CREATE_DATE is also 0 has no change date
// at all, and is read here.
export const CMMAP_CHANGE_DATE_ON_OR_BEFORE =
  '((m.CDB_UPDATE_DATE <> 0 AND m.CDB_UPDATE_DATE <= @changeDate) OR (m.CDB_UPDATE_DATE = 0 AND m.CDB_CREATE_DATE <= @changeDate))';

function throwCamsError(originalError: unknown): never {
  const normalizedError =
    originalError instanceof Error ? originalError : new Error(String(originalError));
  throw getCamsError(normalizedError, MODULE_NAME);
}

export class AcmsGatewayImpl extends AbstractMssqlClient implements AcmsGateway {
  constructor(context: ApplicationContext) {
    // The context carries different database connection configurations.
    // We pick off the configuration specific to this ACMS gateway.
    const config = context.config.acmsDbConfig;
    super(config, MODULE_NAME);
  }

  async getLeadCaseIds(context: ApplicationContext, predicate: AcmsPredicate): Promise<string[]> {
    const input: DbTableFieldSpec[] = [];

    input.push({
      name: 'divisionCode',
      type: mssql.Int,
      value: predicate.divisionCode,
    });

    let query = `
      SELECT ((CASE_DIV * 10000000) + (CASE_YEAR * 100000) + CASE_NUMBER) AS leadCaseId
      FROM [dbo].[CMMDB]
      WHERE CASE_DIV = @divisionCode
      AND (CLOSED_BY_COURT_DATE > 20180101 OR CLOSED_BY_UST_DATE > 20180101 OR (CLOSED_BY_COURT_DATE = 0 and CLOSED_BY_UST_DATE = 0))
      AND CONSOLIDATED_CASE_NUMBER = 0
      AND CONSOLIDATION_TYPE != ' '`;

    // Valid ACMS chapters: 09, 11, 12, 13, 15, 7A, 7N, AC
    // 'AC' is the predecessor to chapter 15. We are not importing these old cases into CAMS.
    // '7A' and '7N' are treated inclusively as chapter 7 cases when importing into CAMS.
    // Leading zero padding is added for chapter 9.

    if (predicate.chapter === '7') {
      query += ` AND CURR_CASE_CHAPT IN ('7A', '7N')`;
    } else {
      query += ` AND CURR_CASE_CHAPT = @chapter`;
      input.push({
        name: 'chapter',
        type: mssql.VarChar,
        value: ('00' + predicate.chapter).slice(-2),
      });
    }

    type ResultType = {
      leadCaseId: string;
    };

    context.logger.debug(MODULE_NAME, `Querying for parameters: ${JSON.stringify(input)}`);
    try {
      const { results } = await this.executeQuery<ResultType>(context, query, input);
      const leadCaseIdsResults = (results as mssql.IResult<ResultType>).recordset;
      return leadCaseIdsResults.map((record) => record.leadCaseId);
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async getConsolidationDetails(
    context: ApplicationContext,
    leadCaseId: string,
  ): Promise<AcmsConsolidation> {
    const input: DbTableFieldSpec[] = [];
    input.push({
      name: `leadCaseId`,
      type: mssql.BigInt,
      value: leadCaseId,
    });

    const query = `
      SELECT
        CONCAT(
          RIGHT('000' + CAST(CASE_DIV AS VARCHAR), 3),
          '-',
          RIGHT('00' + CAST(CASE_YEAR AS VARCHAR), 2),
          '-',
          RIGHT('00000' + CAST(CASE_NUMBER AS VARCHAR), 5)
        ) AS caseId,
        CONSOLIDATION_DATE as consolidationDate,
        CONSOLIDATION_TYPE as consolidationType
      FROM [dbo].[CMMDB]
      WHERE CONSOLIDATED_CASE_NUMBER = @leadCaseId`;

    try {
      const results = await this.executeQuery<AcmsConsolidationMemberCase>(context, query, input);
      const rawResults = (results.results as mssql.IResult<AcmsConsolidationMemberCase>).recordset;

      const formattedLeadCaseId = this.formatCaseId(leadCaseId);
      const memberCases = rawResults
        .filter((bCase) => bCase.caseId !== formattedLeadCaseId)
        .map((bCase) => {
          const date = String(bCase.consolidationDate);
          return {
            ...bCase,
            consolidationType: bCase.consolidationType === 'S' ? 'substantive' : 'administrative',
            consolidationDate: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`,
          };
        });

      context.logger.debug(
        MODULE_NAME,
        `Member caseIds for lead case id ${formattedLeadCaseId}`,
        memberCases,
      );

      return {
        leadCaseId: this.formatCaseId(leadCaseId.toString()),
        memberCases,
      };
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async loadMigrationTable(context: ApplicationContext) {
    const selectIntoQuery = `
      INSERT INTO dbo.CAMS_MIGRATION_TEMP (caseId)
      SELECT CONCAT(
         RIGHT('000' + CAST(CASE_DIV AS VARCHAR), 3),
           '-',
         RIGHT('00' + CAST(CASE_YEAR AS VARCHAR), 2),
           '-',
         RIGHT('00000' + CAST(CASE_NUMBER AS VARCHAR), 5)
        ) AS caseId
      FROM [dbo].[CMMDB]
      WHERE (CLOSED_BY_COURT_DATE > 20180101
      OR CLOSED_BY_UST_DATE > 20180101
      OR (CLOSED_BY_COURT_DATE = 0 and CLOSED_BY_UST_DATE = 0))
      AND DELETE_CODE != 'D'`;

    try {
      await this.executeQuery(context, selectIntoQuery);
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async getMigrationCaseIds(context: ApplicationContext, start: number, end: number) {
    type ResultType = {
      caseId: string;
    };

    const query = `SELECT caseId FROM dbo.CAMS_MIGRATION_TEMP WHERE id BETWEEN ${start} AND ${end}`;
    try {
      const { results } = await this.executeQuery<ResultType>(context, query);
      const caseIdResults = (results as mssql.IResult<ResultType>).recordset;
      return caseIdResults.map((record) => record.caseId);
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async emptyMigrationTable(context: ApplicationContext) {
    const emptyTableQuery = 'TRUNCATE TABLE dbo.CAMS_MIGRATION_TEMP';

    try {
      await this.executeQuery(context, emptyTableQuery);
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async getMigrationCaseCount(context: ApplicationContext) {
    const countQuery = 'SELECT COUNT(*) AS total FROM dbo.CAMS_MIGRATION_TEMP';

    type ResultType = {
      total: number;
    };

    try {
      const { results } = await this.executeQuery<ResultType>(context, countQuery);
      const caseIdResults = (results as mssql.IResult<ResultType>).recordset;
      return caseIdResults[0].total;
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  public async getDeletedCaseIds(
    context: ApplicationContext,
    lastChangeDate: string,
  ): Promise<{ caseIds: string[]; latestDeletedCaseDate: string }> {
    const input: DbTableFieldSpec[] = [];

    const lastChangeDateInt = parseInt(lastChangeDate.replace(/-/g, ''));

    input.push({
      name: 'lastChangeDate',
      type: mssql.Int,
      value: lastChangeDateInt,
    });

    const query = `
      SELECT
        CONCAT(
          RIGHT('000' + CAST(CASE_DIV AS VARCHAR), 3),
          '-',
          RIGHT('00' + CAST(CASE_YEAR AS VARCHAR), 2),
          '-',
          RIGHT('00000' + CAST(CASE_NUMBER AS VARCHAR), 5)
        ) AS caseId,
        LAST_CHANGE_DATE AS lastChangeDate
      FROM [dbo].[CMMDB]
      WHERE DELETE_CODE = 'D'
      AND LAST_CHANGE_DATE > @lastChangeDate
      ORDER BY LAST_CHANGE_DATE DESC`;

    type ResultType = {
      caseId: string;
      lastChangeDate: number;
    };

    try {
      context.logger.debug(MODULE_NAME, `Querying for deleted cases since: ${lastChangeDate}`);
      const { results } = await this.executeQuery<ResultType>(context, query, input);
      const deletedCaseResults = (results as mssql.IResult<ResultType>).recordset;

      const caseIds = deletedCaseResults.map((r) => r.caseId);
      const latestDeletedCaseDate =
        this.latestValidChangeDate(context, deletedCaseResults) ?? lastChangeDate;

      return { caseIds, latestDeletedCaseDate };
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getTrusteeProfessionalIds(
    context: ApplicationContext,
    firstName: string,
    lastName: string,
    state: string,
  ): Promise<string[]> {
    const input: DbTableFieldSpec[] = [
      { name: 'firstName', type: mssql.VarChar, value: firstName },
      { name: 'lastName', type: mssql.VarChar, value: lastName },
      { name: 'state', type: mssql.VarChar, value: state },
    ];

    const query = `
      SELECT
        CONCAT(ACMS.GROUP_DESIGNATOR, '-', RIGHT(CONCAT('0000', ACMS.UST_PROF_CODE), 5)) AS acmsProfessionalId
      FROM [dbo].[CMMPR] AS ACMS
      WHERE ACMS.PROF_FIRST_NAME = @firstName
        AND ACMS.PROF_LAST_NAME = @lastName
        AND ACMS.PROF_STATE = @state
        AND (ACMS.PROF_TYPE = 'TR' OR ACMS.PROF_TYPE IS NULL)`;

    try {
      const { results } = await this.executeQuery<{ acmsProfessionalId: string }>(
        context,
        query,
        input,
      );
      return (results as mssql.IResult<{ acmsProfessionalId: string }>).recordset.map(
        (r) => r.acmsProfessionalId,
      );
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getAllTrusteeProfessionalRecords(
    context: ApplicationContext,
  ): Promise<AcmsTrusteeProfessionalRecord[]> {
    // Pull the full set of ACMS trustee professional records from CMMPR,
    // independent of ATS. Keyed on the compound (GROUP_DESIGNATOR, UST_PROF_CODE)
    // professional ID — never UST_PROF_CODE alone, since one CAMS trustee can hold
    // multiple ACMS professional IDs across groups. Filtered by PROF_TYPE = 'TR'.
    const query = `
      SELECT
        CONCAT(ACMS.GROUP_DESIGNATOR, '-', RIGHT(CONCAT('0000', ACMS.UST_PROF_CODE), 5)) AS acmsProfessionalId,
        ACMS.PROF_FIRST_NAME AS firstName,
        ACMS.PROF_LAST_NAME AS lastName,
        ACMS.PROF_STATE AS state
      FROM [dbo].[CMMPR] AS ACMS
      WHERE ACMS.PROF_TYPE = 'TR'`;

    try {
      const { results } = await this.executeQuery<AcmsTrusteeProfessionalRecord>(
        context,
        query,
        [],
        ACMS_REQUEST_TIMEOUT_MS,
      );
      return (results as mssql.IResult<AcmsTrusteeProfessionalRecord>).recordset;
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getTrusteeProfessionalRecordsPage(
    context: ApplicationContext,
    groupDesignator: string,
    lastUstProfCode: number,
    pageSize: number,
  ): Promise<AcmsTrusteeProfessionalDetailRecord[]> {
    const input: DbTableFieldSpec[] = [
      { name: 'groupDesignator', type: mssql.Char, value: groupDesignator },
      { name: 'lastUstProfCode', type: mssql.Numeric, value: lastUstProfCode },
      { name: 'pageSize', type: mssql.Int, value: pageSize },
    ];

    // Keyset-paginated by UST_PROF_CODE, scoped to a single GROUP_DESIGNATOR — the
    // code is only monotonically increasing within a group, never globally.
    //
    // No placeholder filtering here; skipAdministrativePlaceholder (trustee-match-pipeline-stages.ts)
    // is the single place that decides which records to skip.
    //
    // UST_PROF_CODE < 98000 excludes ACMS's reserved sentinel/dummy trustee code range (known
    // values include 99999 and 98000). These rows must never reach the keyset cursor: since
    // pagination advances the bookmark to the highest UST_PROF_CODE seen, a sentinel row would
    // permanently wedge that group's sync (UST_PROF_CODE > @lastUstProfCode would then never
    // match any real record again).
    const query = `
      SELECT
        CONCAT(ACMS.GROUP_DESIGNATOR, '-', RIGHT(CONCAT('0000', ACMS.UST_PROF_CODE), 5)) AS acmsProfessionalId,
        RTRIM(ACMS.PROF_FIRST_NAME) AS firstName,
        RTRIM(ACMS.PROF_LAST_NAME) AS lastName,
        RTRIM(ACMS.PROF_MI) AS middleInitial,
        RTRIM(ACMS.PROF_ADDRESS1) AS address1,
        RTRIM(ACMS.PROF_ADDRESS2) AS address2,
        RTRIM(ACMS.PROF_CITY) AS city,
        RTRIM(ACMS.PROF_STATE) AS state,
        ACMS.PROF_ZIP AS zip,
        CAST(ACMS.PROF_COMMERCIAL_PHONE_NBR AS VARCHAR(10)) AS phone,
        CAST(ACMS.PROF_FAX_NBR AS VARCHAR(10)) AS fax,
        ACMS.UST_PROF_CODE AS ustProfCode
      FROM [dbo].[CMMPR] AS ACMS
      WHERE ACMS.PROF_TYPE = 'TR'
        AND ACMS.DELETE_CODE != 'D'
        AND ACMS.UST_PROF_CODE < ${ACMS_RESERVED_PROF_CODE_FLOOR}
        AND ACMS.GROUP_DESIGNATOR = @groupDesignator
        AND ACMS.UST_PROF_CODE > @lastUstProfCode
      ORDER BY ACMS.UST_PROF_CODE
      OFFSET 0 ROWS FETCH NEXT @pageSize ROWS ONLY`;

    try {
      const { results } = await this.executeQuery<AcmsTrusteeProfessionalDetailRecord>(
        context,
        query,
        input,
        ACMS_REQUEST_TIMEOUT_MS,
      );
      return (results as mssql.IResult<AcmsTrusteeProfessionalDetailRecord>).recordset;
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getActiveAppointmentsForProfessional(
    context: ApplicationContext,
    groupDesignator: string,
    ustProfCode: number,
  ): Promise<AcmsActiveAppointment[]> {
    const input: DbTableFieldSpec[] = [
      { name: 'groupDesignator', type: mssql.Char, value: groupDesignator },
      { name: 'ustProfCode', type: mssql.Numeric, value: ustProfCode },
    ];

    // "Active" means undisposed — DISP_DATE of 0 or NULL, same convention as
    // getCmmapAppointmentsRaw. Deduplicated to distinct division+chapter pairs
    // since a professional can hold multiple active appointments in the same
    // division/chapter across different cases.
    const query = `
      SELECT DISTINCT
        m.CASE_DIV AS division,
        c.CURR_CASE_CHAPT AS chapter
      FROM [dbo].[CMMAP] m
      INNER JOIN [dbo].[CMMDB] c
        ON m.CASE_DIV = c.CASE_DIV
        AND m.CASE_YEAR = c.CASE_YEAR
        AND m.CASE_NUMBER = c.CASE_NUMBER
      WHERE m.GROUP_DESIGNATOR = @groupDesignator
        AND m.PROF_CODE = @ustProfCode
        AND m.DELETE_CODE != 'D'
        AND c.DELETE_CODE != 'D'
        AND (m.DISP_DATE IS NULL OR m.DISP_DATE = 0)`;

    try {
      const { results } = await this.executeQuery<AcmsActiveAppointment>(context, query, input);
      return (results as mssql.IResult<AcmsActiveAppointment>).recordset;
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getCmmapAppointmentsRaw(
    context: ApplicationContext,
    lastId: number,
    pageSize: number,
    regionId: string,
    changeDate: string,
    match: ChangeDateMatch = 'ON',
  ): Promise<AcmsCaseAppointmentRawRecord[]> {
    const input: DbTableFieldSpec[] = [
      { name: 'lastId', type: mssql.BigInt, value: lastId },
      { name: 'pageSize', type: mssql.Int, value: pageSize },
      { name: 'regionId', type: mssql.Char, value: regionId },
      { name: 'changeDate', type: mssql.Int, value: parseInt(changeDate.replace(/-/g, ''), 10) },
    ];

    // Paginate the CMMAP+CMMDB+CMMPR join first (inner query), then join CMMKE against
    // only the paged rows. Without this subquery pattern the LEFT OUTER JOIN on
    // CMMKE — a table with millions of rows — must be evaluated before pagination,
    // causing SQL timeouts at scale.
    //
    // PROF_CODE < 98000 excludes ACMS's reserved sentinel/dummy trustee code range (same
    // exclusion as getTrusteeProfessionalRecordsPage) -- those codes have no real CMMPR row,
    // so without this filter the INNER JOIN below would silently drop their appointment rows.
    const query = `
      SELECT
        x.id,
        x.CASE_DIV,
        x.CASE_YEAR,
        x.CASE_NUMBER,
        x.GROUP_DESIGNATOR,
        x.PROF_CODE,
        x.APPT_DATE,
        CASE WHEN x.DISP_DATE = 0 THEN NULL ELSE x.DISP_DATE END AS DISP_DATE,
        CASE WHEN x.CASE_FILED_DATE = 0 THEN NULL ELSE x.CASE_FILED_DATE END AS CASE_FILED_DATE,
        x.CURR_CASE_CHAPT,
        CASE WHEN x.CLOSED_BY_COURT_DATE = 0 THEN NULL ELSE x.CLOSED_BY_COURT_DATE END AS CLOSED_BY_COURT_DATE,
        x.REGION_CODE,
        x.CDB_UPDATE_DATE,
        x.PROF_FIRST_NAME,
        x.PROF_LAST_NAME,
        x.PROF_MI,
        x.PROF_ADDRESS1,
        x.PROF_ADDRESS2,
        x.PROF_CITY,
        x.PROF_STATE,
        x.PROF_ZIP,
        x.PROF_COMMERCIAL_PHONE_NBR,
        MAX(ke.ORIGINAL_OCC_DATE) AS REOPENED_DATE
      FROM (
        SELECT
          m.id,
          m.CASE_DIV, m.CASE_YEAR, m.CASE_NUMBER,
          m.GROUP_DESIGNATOR, m.PROF_CODE,
          m.APPT_DATE, m.DISP_DATE,
          m.REGION_CODE, m.CDB_UPDATE_DATE,
          c.CASE_FILED_DATE, c.CURR_CASE_CHAPT,
          c.CLOSED_BY_COURT_DATE,
          p.PROF_FIRST_NAME, p.PROF_LAST_NAME, p.PROF_MI,
          p.PROF_ADDRESS1, p.PROF_ADDRESS2, p.PROF_CITY, p.PROF_STATE,
          p.PROF_ZIP, p.PROF_COMMERCIAL_PHONE_NBR
        FROM [dbo].[CMMAP] m
        INNER JOIN [dbo].[CMMDB] c
          ON m.CASE_DIV = c.CASE_DIV
          AND m.CASE_YEAR = c.CASE_YEAR
          AND m.CASE_NUMBER = c.CASE_NUMBER
        INNER JOIN [dbo].[CMMPR] p
          ON m.GROUP_DESIGNATOR = p.GROUP_DESIGNATOR
          AND m.PROF_CODE = p.UST_PROF_CODE
        WHERE m.id > @lastId
          AND ${CMMAP_ROW_INCLUSION_FILTERS}
          AND m.REGION_CODE = @regionId
          AND ${match === 'ON_OR_BEFORE' ? CMMAP_CHANGE_DATE_ON_OR_BEFORE : CMMAP_CHANGE_DATE_EQUALS}
        ORDER BY m.id
        OFFSET 0 ROWS FETCH NEXT @pageSize ROWS ONLY
      ) AS x
      LEFT OUTER JOIN [dbo].[CMMKE] ke
        ON x.CASE_DIV = ke.CASE_DIV
        AND x.CASE_YEAR = ke.CASE_YEAR
        AND x.CASE_NUMBER = ke.CASE_NUMBER
        AND ke.EVENT_CODE_TYPE = 'O'
        AND ke.EVENT_CODE = 'OCO'
      GROUP BY
        x.id, x.CASE_DIV, x.CASE_YEAR, x.CASE_NUMBER,
        x.GROUP_DESIGNATOR, x.PROF_CODE, x.APPT_DATE, x.DISP_DATE,
        x.CASE_FILED_DATE, x.CURR_CASE_CHAPT,
        x.CLOSED_BY_COURT_DATE,
        x.REGION_CODE, x.CDB_UPDATE_DATE,
        x.PROF_FIRST_NAME, x.PROF_LAST_NAME, x.PROF_MI,
        x.PROF_ADDRESS1, x.PROF_ADDRESS2, x.PROF_CITY, x.PROF_STATE,
        x.PROF_ZIP, x.PROF_COMMERCIAL_PHONE_NBR
      ORDER BY x.id`;

    // Large fetch: set per-request timeout to ACMS_REQUEST_TIMEOUT_MS to accommodate
    // large raw fetches without changing the global pool requestTimeout used by other queries.
    try {
      const { results } = await this.executeQuery<AcmsCaseAppointmentRawRecord>(
        context,
        query,
        input,
        ACMS_REQUEST_TIMEOUT_MS,
      );
      return (results as mssql.IResult<AcmsCaseAppointmentRawRecord>).recordset;
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  async getLatestCmmapChangeDateForRegion(
    context: ApplicationContext,
    regionId: string,
  ): Promise<string | undefined> {
    const input: DbTableFieldSpec[] = [{ name: 'regionId', type: mssql.Char, value: regionId }];

    const latestFrom = `
          FROM [dbo].[CMMAP] m
          INNER JOIN [dbo].[CMMDB] c
            ON m.CASE_DIV = c.CASE_DIV
            AND m.CASE_YEAR = c.CASE_YEAR
            AND m.CASE_NUMBER = c.CASE_NUMBER
          INNER JOIN [dbo].[CMMPR] p
            ON m.GROUP_DESIGNATOR = p.GROUP_DESIGNATOR
            AND m.PROF_CODE = p.UST_PROF_CODE
          WHERE ${CMMAP_ROW_INCLUSION_FILTERS}
            AND m.REGION_CODE = @regionId`;

    // The newest updated row's CDB_UPDATE_DATE and the newest never-updated row's CDB_CREATE_DATE,
    // the same split CMMAP_CHANGE_DATE_EQUALS reads by. Each branch orders by a bare column so it
    // can stop at its first row; MAX is NULL when neither branch has a row.
    const query = `
      SELECT MAX(CHANGE_DATE) AS CHANGE_DATE
      FROM (
        SELECT CHANGE_DATE FROM (
          SELECT TOP 1 m.CDB_UPDATE_DATE AS CHANGE_DATE${latestFrom}
            AND m.CDB_UPDATE_DATE <> 0
          ORDER BY m.CDB_UPDATE_DATE DESC
        ) AS updated
        UNION ALL
        SELECT CHANGE_DATE FROM (
          SELECT TOP 1 m.CDB_CREATE_DATE AS CHANGE_DATE${latestFrom}
            AND m.CDB_UPDATE_DATE = 0
          ORDER BY m.CDB_CREATE_DATE DESC
        ) AS neverUpdated
      ) AS latest`;

    type ResultType = { CHANGE_DATE: number | null };

    try {
      // The never-updated branch can scan most of a region's rows without an index on
      // (CDB_UPDATE_DATE, CDB_CREATE_DATE), so it gets the page query's timeout, not the pool default.
      const { results } = await this.executeQuery<ResultType>(
        context,
        query,
        input,
        ACMS_REQUEST_TIMEOUT_MS,
      );
      const recordset = (results as mssql.IResult<ResultType>).recordset;
      // MAX with no GROUP BY always returns one row; its date is NULL when nothing matched.
      const latest = recordset[0].CHANGE_DATE;
      return latest === null ? undefined : formatAcmsDate(latest);
    } catch (originalError) {
      throwCamsError(originalError);
    }
  }

  private formatCaseId(caseId: string): string {
    const padded = caseId.padStart(10, '0');
    return `${padded.slice(0, 3)}-${padded.slice(3, 5)}-${padded.slice(5)}`;
  }

  /**
   * The first valid LAST_CHANGE_DATE in DESC-ordered rows, as the next deleted-cases bookmark.
   * A malformed date would sort first on every run and, as the bookmark, stop new deletions from
   * being found -- so it is skipped and logged instead (its case is still archived).
   */
  private latestValidChangeDate(
    context: ApplicationContext,
    rows: { caseId: string; lastChangeDate: number }[],
  ): string | undefined {
    for (const row of rows) {
      try {
        return formatAcmsDate(row.lastChangeDate);
      } catch {
        context.logger.warn(
          MODULE_NAME,
          `Skipping malformed LAST_CHANGE_DATE ${row.lastChangeDate} on deleted case ${row.caseId} for the deleted-cases bookmark.`,
        );
      }
    }
    return undefined;
  }
}
