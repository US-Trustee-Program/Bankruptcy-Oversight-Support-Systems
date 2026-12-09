import factory from '../../factory';
import { ApplicationContext } from '../../adapters/types/basic';
import { CaseAssignmentRepository, ApiToDataflowsGateway } from '../gateways.types';
import { CaseAssignment } from '@common/cams/assignments';
import { CaseAssignmentHistory } from '@common/cams/history';
import CaseManagement from '../cases/case-management';
import { CamsUserReference, getCourtDivisionCodes } from '@common/cams/users';
import { CamsRole, CamsRoleType } from '@common/cams/roles';
import { AssignmentError } from './assignment.exception';
import { createAuditRecord } from '@common/cams/auditable';
import { mapDivisionCodeToUstpOffice, UstpOfficeDetails } from '@common/cams/offices';
import {
  elevationHoldings,
  holdersOfRole,
  readActiveElevations,
} from '../user-access/staff-access';
import { getCamsErrorWithStack } from '../../common-errors/error-utilities';

const MODULE_NAME = 'CASE-ASSIGNMENT';

export class CaseAssignmentUseCase {
  private context: ApplicationContext;
  private assignmentRepository: CaseAssignmentRepository;
  private apiToDataflowsGateway: ApiToDataflowsGateway;

  constructor(applicationContext: ApplicationContext) {
    this.context = applicationContext;
    this.assignmentRepository = factory.getAssignmentRepository(applicationContext);
    this.apiToDataflowsGateway = factory.getApiToDataflowsGateway(applicationContext);
  }

  public async createTrialAttorneyAssignments(
    context: ApplicationContext,
    caseId: string,
    newAssignees: CamsUserReference[],
    role: string,
    options: { processRoles?: CamsRoleType[] } = {},
  ): Promise<void> {
    const casesRepo = factory.getCasesRepository(context);
    const userAndProcessRoles = [].concat(context.session.user.roles).concat(options.processRoles);
    if (!userAndProcessRoles.includes(CamsRole.CaseAssignmentManager)) {
      throw new AssignmentError(MODULE_NAME, {
        message: 'User does not have appropriate access to create assignments.',
      });
    }
    const caseManagement = new CaseManagement(context);
    const bCase = await caseManagement.getCaseSummary(context, caseId);
    const offices = getCourtDivisionCodes(context.session.user);
    if (!offices.includes(bCase.courtDivisionCode)) {
      throw new AssignmentError(MODULE_NAME, {
        message: 'User does not have appropriate access to create assignments for this office.',
      });
    }
    if (role === CamsRole.LeadTrialAttorney && newAssignees.length > 1) {
      throw new AssignmentError(MODULE_NAME, {
        message: 'Only one Lead Trial Attorney may be assigned to a case.',
      });
    }
    await this.assignTrialAttorneys(context, caseId, newAssignees, role);

    // Reassign all member cases if this is a joint administration lead case.
    const consolidationReferences = await casesRepo.getConsolidation(caseId);
    const memberCaseIds = consolidationReferences
      .filter(
        (reference) =>
          reference.documentType === 'CONSOLIDATION_FROM' &&
          reference.consolidationType === 'administrative',
      )
      .map((reference) => reference.otherCase.caseId);
    for (const memberCaseId of memberCaseIds) {
      await this.assignTrialAttorneys(context, memberCaseId, newAssignees, role);
    }
  }

  /** Today's check: each assignee is in the office's synced staff with the role and same name. */
  private async validateAssigneesFromOfficeStaff(
    context: ApplicationContext,
    newAssignees: CamsUserReference[],
    assignableRole: string,
    officeCode: string,
  ): Promise<CamsUserReference[]> {
    const officesRepo = factory.getOfficesRepository(context);
    const calls = [];
    const validatedAssignments: CamsUserReference[] = [];
    newAssignees.forEach((assignee) => {
      calls.push(
        officesRepo
          .search({ officeCode, userId: assignee.id, role: assignableRole })
          .then((response) => {
            return response.find((staff) => {
              if (
                staff.roles.includes(assignableRole as CamsRoleType) &&
                staff.name === assignee.name
              ) {
                return true;
              }
            });
          })
          .catch((originalError) => {
            const error = getCamsErrorWithStack(originalError, MODULE_NAME, {
              camsStackInfo: {
                module: MODULE_NAME,
                message: 'Failed while searching for assignments.',
              },
            });
            context.logger.camsError(error);
          }),
      );
    });
    await Promise.all(calls).then((responses) => {
      for (let i = 0; i < calls.length; i++) {
        if (responses[i]) {
          validatedAssignments.push({ id: responses[i].id, name: responses[i].name });
        }
      }
    });
    return validatedAssignments;
  }

  /**
   * Each assignee holds the role for the case's office (or its region, or all regions) as a CAMS
   * permission. Matched by id; the name saved is the one on the permission, so a stored name from
   * the old staff sync (e.g. on a consolidation's lead case) does not fail the check. An assignee who
   * has lost the permission is still accepted when already assigned to the case in the same role, so
   * removing a permission does not revoke existing assignments.
   */
  private async validateAssigneesFromPermissions(
    context: ApplicationContext,
    newAssignees: CamsUserReference[],
    assignableRole: CamsRoleType,
    office: UstpOfficeDetails,
    offices: UstpOfficeDetails[],
    existingAssignments: CaseAssignment[],
  ): Promise<CamsUserReference[]> {
    const [permissions, elevations] = await Promise.all([
      factory.getUserRoleAssignmentRepository(context).findActiveByRoles([assignableRole]),
      readActiveElevations(context),
    ]);
    const holders = holdersOfRole(
      assignableRole,
      office,
      permissions,
      elevationHoldings(elevations, offices),
    );
    return newAssignees
      .map((assignee): CamsUserReference | undefined => {
        const holder = holders.find((h) => h.id === assignee.id);
        if (holder) {
          return { id: holder.id, name: holder.name };
        }
        const retained = existingAssignments.find((a) => a.userId === assignee.id);
        return retained ? { id: retained.userId, name: retained.name } : undefined;
      })
      .filter((assignee): assignee is CamsUserReference => assignee !== undefined);
  }

  private async assignTrialAttorneys(
    context: ApplicationContext,
    caseId: string,
    newAssignees: CamsUserReference[],
    role: string,
  ): Promise<string[]> {
    const casesRepo = factory.getCasesRepository(context);
    const assignmentRepo = factory.getAssignmentRepository(context);
    const bCase = await casesRepo.getSyncedCase(caseId);
    const officesGateway = factory.getOfficesGateway(context);
    const offices = await officesGateway.getOffices(context);
    const divisionCodeMap = mapDivisionCodeToUstpOffice(offices);
    const office = divisionCodeMap.get(bCase.caseId.substring(0, 3));
    const { officeCode } = office;

    const existingAssignmentRecordsMap = await assignmentRepo.getAssignmentsForCases([
      bCase.caseId,
    ]);
    const existingAssignmentRecords = (existingAssignmentRecordsMap.get(bCase.caseId) ?? []).filter(
      (a) => a.role === role,
    );

    const assignableRole = role === CamsRole.LeadTrialAttorney ? CamsRole.TrialAttorney : role;
    const validatedAssignments: CamsUserReference[] = context.featureFlags['cams-role-assignments']
      ? await this.validateAssigneesFromPermissions(
          context,
          newAssignees,
          assignableRole as CamsRoleType,
          office,
          offices,
          existingAssignmentRecords,
        )
      : await this.validateAssigneesFromOfficeStaff(
          context,
          newAssignees,
          assignableRole,
          officeCode,
        );
    if (validatedAssignments.length !== newAssignees.length) {
      throw new AssignmentError(MODULE_NAME, {
        message: 'Invalid assignments found.',
        data: { newAssignments: newAssignees, validatedAssignments },
      });
    }

    const listOfAssignments: CaseAssignment[] = [];
    const attorneys = [...new Set(validatedAssignments)];
    const currentDate = new Date().toISOString();
    attorneys.forEach((attorney) => {
      const assignment = createAuditRecord<CaseAssignment>(
        {
          documentType: 'ASSIGNMENT',
          caseId: bCase.caseId,
          userId: attorney.id,
          name: attorney.name,
          role: CamsRole[role] as string,
          assignedOn: currentDate,
        },
        context.session?.user,
      );
      assignment.updatedOn = currentDate;
      listOfAssignments.push(assignment);
    });
    const listOfAssignmentIdsCreated: string[] = [];

    const addedAssignments = [];
    const removedAssignments = [];

    for (const existingAssignment of existingAssignmentRecords) {
      const stillAssigned = listOfAssignments.find((newAssignment) => {
        return (
          newAssignment.userId === existingAssignment.userId &&
          newAssignment.role === existingAssignment.role
        );
      });
      if (!stillAssigned) {
        const updatedAssignment = {
          ...existingAssignment,
          unassignedOn: new Date().toISOString(),
        };
        await assignmentRepo.update(updatedAssignment);
        removedAssignments.push(updatedAssignment);
      }
    }

    for (const assignment of listOfAssignments) {
      const existingAssignment = existingAssignmentRecords.find((ea) => {
        return ea.userId === assignment.userId && ea.role === assignment.role;
      });
      if (!existingAssignment) {
        addedAssignments.push(assignment);
        const assignmentId = await assignmentRepo.create(assignment);
        if (!listOfAssignmentIdsCreated.includes(assignmentId)) {
          listOfAssignmentIdsCreated.push(assignmentId);
        }
      }
    }

    const newAssignmentRecordsMap = await assignmentRepo.getAssignmentsForCases([bCase.caseId]);
    const newAssignmentRecords = newAssignmentRecordsMap.get(bCase.caseId);
    const history = createAuditRecord<CaseAssignmentHistory>(
      {
        caseId: bCase.caseId,
        documentType: 'AUDIT_ASSIGNMENT',
        before: existingAssignmentRecords,
        after: newAssignmentRecords,
      },
      context.session?.user,
    );
    history.updatedOn = currentDate;
    await casesRepo.createCaseHistory(history);

    for (const assignment of [...addedAssignments, ...removedAssignments]) {
      try {
        await this.apiToDataflowsGateway.queueCaseAssignmentEvent(assignment);
      } catch (queueError) {
        context.logger.error(
          MODULE_NAME,
          `Failed to enqueue staff assignment event for case ${assignment.caseId}, user ${assignment.userId}.`,
          queueError,
        );
      }
    }

    context.logger.info(
      MODULE_NAME,
      `Updated assignments for case number ${bCase.caseId}.`,
      listOfAssignmentIdsCreated,
    );
    return listOfAssignmentIdsCreated;
  }

  public async findAssignmentsByCaseId(caseIds: string[]): Promise<Map<string, CaseAssignment[]>> {
    const assignmentRepo = factory.getAssignmentRepository(this.context);
    return await assignmentRepo.getAssignmentsForCases(caseIds);
  }

  public async getCaseLoad(userId: string): Promise<number> {
    const assignments = await this.getCaseAssignments(userId);
    return assignments.length;
  }

  public async getCaseAssignments(userId: string): Promise<CaseAssignment[]> {
    const assignmentRepo = factory.getAssignmentRepository(this.context);
    return await assignmentRepo.findAssignmentsByAssignee(userId);
  }
}
