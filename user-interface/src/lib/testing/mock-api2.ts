import { SystemConfig, SystemConfigStatus } from '@common/cams/system-config';
import { CamsHttpError } from '@/lib/models/api';
import { ResponseBody } from '@common/api/response';
import { includesIgnoringCase } from '@common/string-helper';
import { ObjectKeyVal } from '../type-declarations/basic';
import { Consolidation, ConsolidationFrom, ConsolidationTo } from '@common/cams/events';
import {
  CaseDetail,
  CaseDocket,
  CaseNote,
  CaseNoteInput,
  CasesPagination,
  CaseSummary,
  SyncedCase,
} from '@common/cams/cases';
import { AttorneyUser, CamsUserReference, PrivilegedIdentityUser, Staff } from '@common/cams/users';
import { CaseAssignment, StaffAssignmentAction } from '@common/cams/assignments';
import { CaseHistory } from '@common/cams/history';
import { CamsSession } from '@common/cams/session';
import { CourtDivisionDetails } from '@common/cams/courts';
import {
  ConsolidationOrder,
  ConsolidationOrderActionApproval,
  ConsolidationOrderActionRejection,
  FlexibleTransferOrderAction,
  Order,
} from '@common/cams/orders';
import {
  EnrichedTrusteeMatchVerification,
  TrusteeMatchVerificationListItem,
} from '@common/cams/trustee-match-verification';
import {
  TrusteeAppointmentRefreshResult,
  TrusteeAppointmentVerificationDetail,
  TrusteeAppointmentVerificationListItem,
} from '@common/cams/trustee-appointment-verification';
import { CasesSearchPredicate } from '@common/api/search';
import { UstpOfficeDetails } from '@common/cams/offices';
import { MOCKED_USTP_OFFICES_ARRAY } from '@common/cams/test-utilities/offices.mock';
import {
  ElevatePrivilegedUserAction,
  RoleAndOfficeGroupNames,
} from '@common/cams/privileged-identity';
import {
  Trustee,
  TrusteeHistory,
  TrusteeInput,
  TrusteeListItem,
  TrusteeOversightAssignment,
  TrusteePatchBody,
} from '@common/cams/trustees';
import {
  CaseTrusteeAppointmentHistory,
  RegionCaseAppointmentSource,
  TrusteeAppointmentInput,
  TrusteeCaseListItem,
} from '@common/cams/trustee-appointments';
import { TrusteeStaff, TrusteeStaffInput } from '@common/cams/trustee-staff';
import { TrusteeNote, TrusteeNoteInput } from '@common/cams/trustee-notes';
import { TrusteeSearchResult } from '@common/cams/trustee-search';
import { TrusteeUpcomingKeyDates } from '@common/cams/trustee-upcoming-key-dates';
import { BankProfile } from '@common/cams/banks';
import {
  NotificationRoutingRecord,
  NotificationRoutingUpdateInput,
  NOTIFICATION_ROUTING_DEFINITIONS,
} from '@common/cams/notifications';
import { BankruptcySoftwareProfile } from '@common/cams/bankruptcy-software';
import { TrusteeSerializedState } from '@common/cams/trustee-match-pipeline';
import generatedTrusteeMatchFindings from '@common/cams/test-utilities/trustee-match-findings.generated.json';
import { CamsRole, CamsRoleType, OversightRoleType } from '@common/cams/roles';
import {
  activeKeyFor,
  ALL_SCOPE,
  inactiveKeyFor,
  isNoRegion,
  isPartialNoRegion,
  NO_REGION,
  CamsUsersPredicate,
  PermissionScope,
  scopesOverlap,
  matchesScopeFilter,
  CamsUserWithPermissions,
  PermissionChange,
  PermissionChangesPredicate,
  PermissionRemovalRequest,
  RoleAssignmentGrantRequest,
  UserRoleAssignment,
} from '@common/cams/user-access';
import {
  TRUSTEE_PROFILE_FIELDS,
  TRUSTEE_DATA_EMAIL_OUTCOMES,
  TrusteeDataCause,
  TrusteeDataDifference,
  TrusteeDataDifferenceCategory,
  TrusteeDataReportRows,
  TrusteeDataReportRun,
  TrusteeDataReportStatus,
  TrusteeDataReportSummary,
} from '@common/cams/trustee-data-report';

// Helper to generate a random ID
function randomId() {
  return (
    'guid-' +
    Math.floor(Math.random() * 100000)
      .toString()
      .padStart(5, '0')
  );
}

// Helper to generate a random case number
function randomCaseNumber() {
  return (Math.floor(Math.random() * 90000) + 10000).toString();
}

// Helper to generate mock JWT token
function generateMockJWT(): string {
  const header = { typ: 'JWT', alg: 'HS256' };
  // Set expiration far in the future to avoid session timeout issues
  const futureExpiration = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60; // 1 year from now
  const payload = {
    iss: 'http://fake.issuer.com/oauth2/default',
    sub: 'user@fake.com',
    aud: 'fakeApi',
    exp: futureExpiration,
    groups: [],
  };
  // Generate signature at runtime to avoid base64 literals in source
  const signature = btoa('MOCK_SIGNATURE_FOR_TESTING_ONLY_NOT_REAL');

  const encodedHeader = btoa(JSON.stringify(header));
  const encodedPayload = btoa(JSON.stringify(payload));

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

const caseDocketEntries = [
  {
    sequenceNumber: 1,
    documentNumber: 1,
    dateFiled: '2025-12-30',
    summaryText: 'Alias calco decumbo constans voluptatum.',
    fullText:
      'Clementia colo concedo amplus natus. Provident cauda tergiversatio verumtamen aegre officiis enim aiunt adnuo thorax. Tremo tonsor defaeco adamo coadunatio vinculum cupiditas cubitum totidem.',
    documents: [
      {
        fileUri: '001-24-00001-1-0.pdf',
        fileSize: 594618,
        fileLabel: '0',
      },
      {
        fileUri: '001-24-00001-1-1.pdf',
        fileSize: 308742,
        fileLabel: '1',
      },
    ],
  },
  {
    sequenceNumber: 1,
    documentNumber: 1,
    dateFiled: '2024-12-10',
    summaryText: 'Abstergo vitiosus vindico deripio conventus ager tricesimus.',
    fullText:
      'Depulso demergo aedificium tam vacuus convoco cunabula. Volubilis aggredior ocer. Accusamus tenus contego succurro reprehenderit optio tutamen.',
    documents: [
      {
        fileUri: '001-24-00001-1-0.pdf',
        fileSize: 239817,
        fileLabel: '0',
      },
      {
        fileUri: '001-24-00001-1-1.pdf',
        fileSize: 390324,
        fileLabel: '1',
      },
    ],
  },
  {
    sequenceNumber: 1,
    documentNumber: 1,
    dateFiled: '2024-08-12',
    summaryText: 'Tempus abscido cubicularis officiis apto bardus.',
    fullText:
      'Tamisium creator nulla dedico cuius arguo absens molestias aufero timidus. Et terga caute textus subnecto tener. Aqua vomica basium vito conspergo vespillo varius.',
    documents: [],
  },
  {
    sequenceNumber: 1,
    documentNumber: 1,
    dateFiled: '2024-10-21',
    summaryText: 'Careo stillicidium voluptatum.',
    fullText:
      'Vacuus denuo alienus ocer defungo sortitus utilis. Subvenio depulso assentator conscendo. At cribro tum despecto vita decipio.',
    documents: [
      {
        fileUri: '001-24-00001-1-0.pdf',
        fileSize: 319123,
        fileLabel: '0',
      },
      {
        fileUri: '001-24-00001-1-1.pdf',
        fileSize: 983012,
        fileLabel: '1',
      },
      {
        fileUri: '001-24-00001-1-2.pdf',
        fileSize: 718038,
        fileLabel: '2',
      },
    ],
  },
  {
    sequenceNumber: 1,
    documentNumber: 1,
    dateFiled: '2026-08-07',
    summaryText: 'Alo accusantium conduco succedo sponte ceno.',
    fullText:
      'Sursum ver cometes ultio verto appositus triumphus. Copia sponte abeo totus aeneus utilis bonus suscipio terra. Amplitudo decerno peior.',
    documents: [
      {
        fileUri: '001-24-00001-1-0.pdf',
        fileSize: 950943,
        fileLabel: '0',
      },
      {
        fileUri: '001-24-00001-1-1.pdf',
        fileSize: 967201,
        fileLabel: '1',
      },
    ],
  },
];

const resourceActionTrusteeNotes = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'First Trustee Note',
    documentType: 'TRUSTEE_NOTE',
    trusteeId: 'trustee-001',
    content: '<p>This is a test trustee note with <strong>rich text</strong>.</p>',
    updatedOn: '2024-01-15T10:30:00.000Z',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2024-01-15T10:30:00.000Z',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit trustee note',
        method: 'PUT',
        path: '/trustees/${trusteeId}/notes/${id}',
      },
      {
        actionName: 'remove trustee note',
        method: 'DELETE',
        path: '/trustees/${trusteeId}/notes/${id}',
      },
    ],
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    title: 'Second Trustee Note',
    documentType: 'TRUSTEE_NOTE',
    trusteeId: 'trustee-001',
    content: '<p>Another note about trustee activities.</p>',
    updatedOn: '2024-02-20T14:45:00.000Z',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2024-02-20T14:45:00.000Z',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit trustee note',
        method: 'PUT',
        path: '/trustees/${trusteeId}/notes/${id}',
      },
      {
        actionName: 'remove trustee note',
        method: 'DELETE',
        path: '/trustees/${trusteeId}/notes/${id}',
      },
    ],
  },
];

const resourceActionCaseNotes = [
  {
    id: '86531537-2350-463B-A28F-F218E122B458',
    title: 'Note Title',
    documentType: 'NOTE',
    caseId: '101-12-12345',
    content: 'Test Note',
    updatedOn: '2023-01-29',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2023-01-29',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit note',
        method: 'PUT',
        path: '/cases/${caseId}/notes/${id}',
      },
      {
        actionName: 'remove note',
        method: 'DELETE',
        path: '/cases/${caseId}/notes/${id}',
      },
    ],
  },
  {
    id: 'A1B2C3D4-E5F6-7890-ABCD-EF1234567890',
    title: 'Note Title',
    documentType: 'NOTE',
    caseId: '101-12-12345',
    content: 'Test Note',
    updatedOn: '2023-01-29',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2023-01-29',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit note',
        method: 'PUT',
        path: '/cases/${caseId}/notes/${id}',
      },
      {
        actionName: 'remove note',
        method: 'DELETE',
        path: '/cases/${caseId}/notes/${id}',
      },
    ],
  },
  {
    id: '12345678-90AB-CDEF-1234-567890ABCDEF',
    title: 'Note Title',
    documentType: 'NOTE',
    caseId: '101-12-12345',
    content: 'Test Note',
    updatedOn: '2023-01-29',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2023-01-29',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit note',
        method: 'PUT',
        path: '/cases/${caseId}/notes/${id}',
      },
      {
        actionName: 'remove note',
        method: 'DELETE',
        path: '/cases/${caseId}/notes/${id}',
      },
    ],
  },
  {
    id: 'FEDCBA98-7654-3210-FEDC-BA9876543210',
    title: 'Note Title',
    documentType: 'NOTE',
    caseId: '101-12-12345',
    content: 'Test Note',
    updatedOn: '2023-01-29',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2023-01-29',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit note',
        method: 'PUT',
        path: '/cases/${caseId}/notes/${id}',
      },
      {
        actionName: 'remove note',
        method: 'DELETE',
        path: '/cases/${caseId}/notes/${id}',
      },
    ],
  },
  {
    id: '11223344-5566-7788-99AA-BBCCDDEEFF00',
    title: 'Note Title',
    documentType: 'NOTE',
    caseId: '101-12-12345',
    content: 'Test Note',
    updatedOn: '2023-01-29',
    updatedBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    createdOn: '2023-01-29',
    createdBy: {
      id: '==MOCKUSER=user@fake.com==',
      name: "Martha's Son",
    },
    _actions: [
      {
        actionName: 'edit note',
        method: 'PUT',
        path: '/cases/${caseId}/notes/${id}',
      },
      {
        actionName: 'remove note',
        method: 'DELETE',
        path: '/cases/${caseId}/notes/${id}',
      },
    ],
  },
];

const caseDetails = {
  debtor: {
    name: 'Trevor Shields',
    address1: '347 Balmoral Road',
    address2: 'Apt. 717',
    address3: 'suite 100',
    cityStateZipCountry: 'Kyleehaven, NH, 33462, US',
    phone: '1-204-717-9520',
    extension: '516854',
    email: 'Aiyana47@hotmail.com',
    ssn: '111-22-3333',
    taxId: '12-3456789',
    additionalIdentifiers: {
      names: ['T. Shields', 'Trevor A. Shields'],
      ssns: ['222-33-4444', '333-44-5555'],
      taxIds: ['98-7654321', '11-1111111'],
    },
  },
  officeName: 'Santa Ana',
  officeCode: '8',
  courtId: '0973',
  courtName: 'Central District of California',
  courtDivisionCode: '738',
  courtDivisionName: 'Santa Ana',
  groupDesignator: 'SA',
  regionId: '16',
  regionName: 'LOS ANGELES',
  state: 'CA',
  dxtrId: '0',
  caseId: '101-12-12345',
  chapter: '15',
  caseTitle: 'Test Case Title',
  dateFiled: '2025-09-19',
  debtorTypeCode: 'CB',
  debtorTypeLabel: 'Corporate Business',
  assignments: [],
  transfers: [],
  consolidation: [],
  debtorAttorney: {
    name: 'Miss Toni Quitzon',
    address1: '436 Walnut Street',
    address2: 'Apt. 545',
    address3: 'suite 100',
    cityStateZipCountry: 'Gislasonland, AK, 46119-2320, US',
    phone: '218-634-1652',
    email: 'Antone.Hettinger@yahoo.com',
    office: 'Adams - Watsica',
  },
  judgeName: 'Rafael Padberg-Langworth',
  _actions: [
    {
      actionName: 'manage assignments',
      method: 'POST',
      path: '/case-assignments/${caseId}',
    },
  ],
  petitionLabel: 'Voluntary',
  jointDebtor: {
    name: 'Morgan Shields',
    address1: '347 Balmoral Road',
    address2: 'Apt. 717',
    address3: 'suite 100',
    cityStateZipCountry: 'Kyleehaven, NH, 33462, US',
    phone: '1-204-717-9521',
    email: 'morgan.shields@hotmail.com',
    ssn: '444-55-6666',
    taxId: '22-3456789',
    additionalIdentifiers: {
      names: ['M. Shields', 'Morgan B. Shields'],
      ssns: ['555-66-7777', '666-77-8888'],
      taxIds: ['33-4444444', '44-5555555'],
    },
  },
  trustee: {
    name: 'Frances Armstrong',
    legacy: {
      address1: '22156 Old Military Road',
      address2: 'Suite 411',
      address3: 'suite 100',
      cityStateZipCountry: 'East Monteburgh, AL, 22360, US',
      phone: '(553) 469-4817 x7050',
      email: 'Kylie.Haley@gmail.com',
    },
  },
};

const courts = [
  {
    officeName: 'Juneau',
    officeCode: '1',
    courtId: '097-',
    courtName: 'District of Alaska',
    courtDivisionCode: '710',
    courtDivisionName: 'Juneau',
    groupDesignator: 'AK',
    regionId: '18',
    regionName: 'SEATTLE',
    state: 'AK',
  },
  {
    officeName: 'Nome',
    officeCode: '2',
    courtId: '097-',
    courtName: 'District of Alaska',
    courtDivisionCode: '720',
    courtDivisionName: 'Nome',
    groupDesignator: 'AK',
    regionId: '18',
    regionName: 'SEATTLE',
    state: 'AK',
  },
  {
    officeName: 'Anchorage',
    officeCode: '3',
    courtId: '097-',
    courtName: 'District of Alaska',
    courtDivisionCode: '730',
    courtDivisionName: 'Anchorage',
    groupDesignator: 'AK',
    regionId: '18',
    regionName: 'SEATTLE',
    state: 'AK',
  },
  {
    officeName: 'Fairbanks',
    officeCode: '4',
    courtId: '097-',
    courtName: 'District of Alaska',
    courtDivisionCode: '740',
    courtDivisionName: 'Fairbanks',
    groupDesignator: 'AK',
    regionId: '18',
    regionName: 'SEATTLE',
    state: 'AK',
  },
  {
    officeName: 'Ketchikan',
    officeCode: '5',
    courtId: '097-',
    courtName: 'District of Alaska',
    courtDivisionCode: '750',
    courtDivisionName: 'Ketchikan',
    groupDesignator: 'AK',
    regionId: '18',
    regionName: 'SEATTLE',
    state: 'AK',
  },
];

const consolidation: Array<ConsolidationTo | ConsolidationFrom> = [
  {
    caseId: '999-99-93507',
    consolidationType: 'administrative',
    documentType: 'CONSOLIDATION_TO',
    orderDate: '2026-06-25',
    otherCase: {
      officeName: 'Columbus',
      officeCode: '4',
      courtId: '113G',
      courtName: 'Middle District of Georgia',
      courtDivisionCode: '334',
      courtDivisionName: 'Columbus',
      groupDesignator: 'MC',
      regionId: '21',
      regionName: 'ATLANTA',
      state: 'GA',
      dxtrId: '0',
      caseId: '999-99-00001',
      chapter: '12',
      caseTitle: 'Candace West-Barrows',
      dateFiled: '2025-03-30',
      debtorTypeCode: 'CB',
      debtorTypeLabel: 'Corporate Business',
    },
    updatedBy: {
      id: '123',
      name: 'Diane Nikolaus',
    },
    updatedOn: '2025-01-26',
  },
  {
    caseId: '999-99-00001',
    consolidationType: 'administrative',
    documentType: 'CONSOLIDATION_FROM',
    orderDate: '2026-05-12',
    otherCase: {
      officeName: 'Paducah',
      officeCode: '5',
      courtId: '0644',
      courtName: 'Western District of Kentucky',
      courtDivisionCode: '445',
      courtDivisionName: 'Paducah',
      groupDesignator: 'LO',
      regionId: '8',
      regionName: 'MEMPHIS',
      state: 'KY',
      dxtrId: '0',
      caseId: '445-99-81271',
      chapter: '12',
      caseTitle: 'Kurt Hudson II',
      dateFiled: '2025-07-27',
      debtorTypeCode: 'IC',
      debtorTypeLabel: 'Individual Consumer',
    },
    updatedBy: {
      id: '123',
      name: 'Dr. Terrell Zieme',
    },
    updatedOn: '2026-01-25',
  },
  {
    caseId: '999-99-00001',
    consolidationType: 'administrative',
    documentType: 'CONSOLIDATION_FROM',
    orderDate: '2026-03-05',
    otherCase: {
      officeName: 'Las Vegas',
      officeCode: '2',
      courtId: '0978',
      courtName: 'District of Nevada',
      courtDivisionCode: '782',
      courtDivisionName: 'Las Vegas',
      groupDesignator: 'LV',
      regionId: '17',
      regionName: 'SAN FRANCISCO',
      state: 'NV',
      dxtrId: '0',
      caseId: '782-99-50119',
      chapter: '11',
      caseTitle: 'Ms. Lila Ritchie',
      dateFiled: '2024-04-06',
      debtorTypeCode: 'IC',
      debtorTypeLabel: 'Individual Consumer',
    },
    updatedBy: {
      id: '123',
      name: 'Jackie Crona',
    },
    updatedOn: '2024-12-20',
  },
];

const consolidationLeadCase = {
  debtor: {
    name: 'Dave Wintheiser',
    address1: '857 Terrell Mall',
    address2: 'Apt. 752',
    address3: 'suite 100',
    cityStateZipCountry: 'Woodbury, UT, 13173, US',
    phone: '1-234-583-5585',
    extension: '549450',
    email: 'Reggie_Skiles46@gmail.com',
  },
  officeName: 'Columbus',
  officeCode: '4',
  courtId: '113G',
  courtName: 'Middle District of Georgia',
  courtDivisionCode: '334',
  courtDivisionName: 'Columbus',
  groupDesignator: 'MC',
  regionId: '21',
  regionName: 'ATLANTA',
  state: 'GA',
  dxtrId: '0',
  caseId: '999-99-00001',
  chapter: '12',
  caseTitle: 'Candace West-Barrows',
  dateFiled: '2025-03-30',
  debtorTypeCode: 'CB',
  debtorTypeLabel: 'Corporate Business',
  assignments: [],
  transfers: [],
  consolidation: [
    {
      caseId: '999-99-93507',
      consolidationType: 'administrative',
      documentType: 'CONSOLIDATION_TO',
      orderDate: '2026-06-25',
      otherCase: {
        debtor: {
          name: 'Dave Wintheiser',
          address1: '857 Terrell Mall',
          address2: 'Apt. 752',
          address3: 'suite 100',
          cityStateZipCountry: 'Woodbury, UT, 13173, US',
          phone: '1-234-583-5585',
          extension: '549450',
          email: 'Reggie_Skiles46@gmail.com',
        },
        officeName: 'Columbus',
        officeCode: '4',
        courtId: '113G',
        courtName: 'Middle District of Georgia',
        courtDivisionCode: '334',
        courtDivisionName: 'Columbus',
        groupDesignator: 'MC',
        regionId: '21',
        regionName: 'ATLANTA',
        state: 'GA',
        dxtrId: '0',
        caseId: '999-99-00001',
        chapter: '12',
        caseTitle: 'Candace West-Barrows',
        dateFiled: '2025-03-30',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
      },
      updatedBy: {
        id: '123',
        name: 'Diane Nikolaus',
      },
      updatedOn: '2025-01-26',
    },
    {
      caseId: '999-99-00001',
      consolidationType: 'administrative',
      documentType: 'CONSOLIDATION_FROM',
      orderDate: '2026-05-12',
      otherCase: {
        debtor: {
          name: 'Brent Kassulke',
          address1: '124 Leatha Loop',
          address2: 'Suite 810',
          address3: 'suite 100',
          cityStateZipCountry: 'West Anthony, WI, 03510-3711, US',
          phone: '862.755.2942 x6107',
          extension: '756198',
          email: 'Monserrat.Schroeder@hotmail.com',
        },
        officeName: 'Paducah',
        officeCode: '5',
        courtId: '0644',
        courtName: 'Western District of Kentucky',
        courtDivisionCode: '445',
        courtDivisionName: 'Paducah',
        groupDesignator: 'LO',
        regionId: '8',
        regionName: 'MEMPHIS',
        state: 'KY',
        dxtrId: '0',
        caseId: '445-99-81271',
        chapter: '12',
        caseTitle: 'Kurt Hudson II',
        dateFiled: '2025-07-27',
        debtorTypeCode: 'IC',
        debtorTypeLabel: 'Individual Consumer',
      },
      updatedBy: {
        id: '123',
        name: 'Dr. Terrell Zieme',
      },
      updatedOn: '2026-01-25',
    },
    {
      caseId: '999-99-00001',
      consolidationType: 'administrative',
      documentType: 'CONSOLIDATION_FROM',
      orderDate: '2026-03-05',
      otherCase: {
        debtor: {
          name: 'Kristopher Hartmann',
          address1: '154 Oxford Road',
          address2: 'Suite 859',
          address3: 'suite 100',
          cityStateZipCountry: 'Hayward, NV, 87284, US',
          phone: '(609) 777-0451 x81084',
          extension: '948213',
          email: 'Kirsten28@gmail.com',
        },
        officeName: 'Las Vegas',
        officeCode: '2',
        courtId: '0978',
        courtName: 'District of Nevada',
        courtDivisionCode: '782',
        courtDivisionName: 'Las Vegas',
        groupDesignator: 'LV',
        regionId: '17',
        regionName: 'SAN FRANCISCO',
        state: 'NV',
        dxtrId: '0',
        caseId: '782-99-50119',
        chapter: '11',
        caseTitle: 'Ms. Lila Ritchie',
        dateFiled: '2024-04-06',
        debtorTypeCode: 'IC',
        debtorTypeLabel: 'Individual Consumer',
      },
      updatedBy: {
        id: '123',
        name: 'Jackie Crona',
      },
      updatedOn: '2024-12-20',
    },
  ],
  debtorAttorney: {
    name: 'Jackie Will',
    address1: '84532 Burnice Lakes',
    address2: 'Apt. 313',
    address3: 'suite 100',
    cityStateZipCountry: 'Ebonyport, ID, 44210-5170, US',
    phone: '471-517-2124 x423',
    email: 'Sonny86@yahoo.com',
    office: 'Wilderman, Glover and Strosin',
  },
  judgeName: 'Geraldine Morar',
  _actions: [],
};

// One ambiguous DXTR identity task: two CAMS candidates whose street and phone differ from the
// source record, so the comparison table shows warning markers on fake-API runs. Its findings are
// the real pipeline's output for the multipleCandidates fixture scenario, imported as plain JSON:
// MockData would pull faker into the app bundle.
const trusteeMatchFindings =
  generatedTrusteeMatchFindings.multipleCandidates as TrusteeSerializedState;

const trusteeMatchVerificationDetail: EnrichedTrusteeMatchVerification = {
  id: 'e8c1f0a2-identity-task-multimatch',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  caseId: '081-22-11111',
  courtId: '0881',
  status: 'pending',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  sourceTrustee: trusteeMatchFindings.sourceRaw,
  findings: trusteeMatchFindings,
  fingerprint: 'mock-fingerprint',
  variant: 't multimatch',
  taskDate: '2026-01-15T10:00:00.000Z',
  updatedOn: '2026-01-15T10:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  affectedCaseIds: ['081-22-11111'],
};

// One caseless ambiguous DXTR identity task: no caseId/courtId at all, no
// affected cases. Its findings are the real pipeline's output for the multipleCandidatesCaseless
// fixture scenario, imported as plain JSON for the same reason as trusteeMatchFindings above.
const trusteeMatchCaselessFindings =
  generatedTrusteeMatchFindings.multipleCandidatesCaseless as TrusteeSerializedState;

const trusteeMatchVerificationCaselessDetail: EnrichedTrusteeMatchVerification = {
  id: 'e8c1f0a2-identity-task-caseless',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  status: 'pending',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  sourceTrustee: trusteeMatchCaselessFindings.sourceRaw,
  findings: trusteeMatchCaselessFindings,
  fingerprint: 'mock-fingerprint-caseless',
  variant: 'c caselessmatch',
  taskDate: '2026-01-20T10:00:00.000Z',
  updatedOn: '2026-01-20T10:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  affectedCaseIds: [],
};

// One ambiguous DXTR identity task with 7 candidates: exercises the comparison table's
// pagination past the first 5. Its findings are the real pipeline's output for the
// manyCandidates fixture scenario, imported as plain JSON for the same reason as
// trusteeMatchFindings above.
const trusteeMatchManyCandidatesFindings =
  generatedTrusteeMatchFindings.manyCandidates as TrusteeSerializedState;

const trusteeMatchVerificationManyCandidatesDetail: EnrichedTrusteeMatchVerification = {
  id: 'e8c1f0a2-identity-task-manycandidates',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  caseId: '091-99-21596',
  courtId: '0209',
  status: 'pending',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  sourceTrustee: trusteeMatchManyCandidatesFindings.sourceRaw,
  findings: trusteeMatchManyCandidatesFindings,
  fingerprint: 'mock-fingerprint-manycandidates',
  variant: 's sevenway',
  taskDate: '2026-01-25T10:00:00.000Z',
  updatedOn: '2026-01-25T10:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  affectedCaseIds: ['091-99-21596'],
};

// One approved DXTR identity task: a resolved-view fixture (status: approved,
// resolvedTrusteeId/resolvedTrusteeName set), exercising the "Original Trustee Information
// Received" table the accordion renders straight from the list response. Never added to
// trusteeMatchVerificationDetailsById - the resolved view never fetches detail (see
// TrusteeMatchVerificationAccordion's own "does not fetch detail when manually expanded" test).
const trusteeMatchVerificationApprovedDetail: EnrichedTrusteeMatchVerification = {
  id: 'e8c1f0a2-identity-task-approved',
  documentType: 'TRUSTEE_MATCH_VERIFICATION',
  taskType: 'trustee-match',
  caseId: '081-22-44444',
  courtId: '0881',
  status: 'approved',
  mismatchReason: 'ambiguous',
  source: 'DXTR',
  sourceTrustee: trusteeMatchFindings.sourceRaw,
  resolvedTrusteeId: 'trustee-1',
  resolvedTrusteeName: 'Pat Approved',
  findings: trusteeMatchFindings,
  fingerprint: 'mock-fingerprint-approved',
  variant: 'a approvedmatch',
  taskDate: '2026-01-18T10:00:00.000Z',
  updatedOn: '2026-01-18T10:00:00.000Z',
  updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
  affectedCaseIds: ['081-22-44444'],
};

function toListItem(detail: EnrichedTrusteeMatchVerification): TrusteeMatchVerificationListItem {
  return {
    id: detail.id,
    documentType: detail.documentType,
    taskType: detail.taskType,
    caseId: detail.caseId,
    courtId: detail.courtId,
    status: detail.status,
    mismatchReason: detail.mismatchReason,
    source: detail.source,
    sourceTrustee: detail.sourceTrustee,
    affectedCaseCount: detail.affectedCaseIds.length,
    affectedCaseIds: detail.affectedCaseIds,
    taskDate: detail.taskDate,
  };
}

const trusteeMatchVerificationDetailsById: Record<string, EnrichedTrusteeMatchVerification> = {
  [trusteeMatchVerificationDetail.id]: trusteeMatchVerificationDetail,
  [trusteeMatchVerificationCaselessDetail.id]: trusteeMatchVerificationCaselessDetail,
  [trusteeMatchVerificationManyCandidatesDetail.id]: trusteeMatchVerificationManyCandidatesDetail,
};

const trusteeMatchVerificationOrders: TrusteeMatchVerificationListItem[] = [
  toListItem(trusteeMatchVerificationDetail),
  toListItem(trusteeMatchVerificationCaselessDetail),
  toListItem(trusteeMatchVerificationManyCandidatesDetail),
  toListItem(trusteeMatchVerificationApprovedDetail),
];

const trusteeAppointmentVerifications: TrusteeAppointmentVerificationListItem[] = [
  {
    id: 'appointment-task-1',
    documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
    taskType: 'trustee-appointment',
    trusteeId: 'trustee-1',
    courtId: '081',
    courtName: 'Southern District of New York',
    divisionCode: '081',
    courtDivisionName: 'Manhattan',
    chapter: '7',
    reason: 'no-appointment',
    status: 'pending',
    taskDate: '2026-11-01T00:00:00.000Z',
    caseCount: 1,
  },
  {
    id: 'appointment-task-2',
    documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
    taskType: 'trustee-appointment',
    trusteeId: 'trustee-2',
    courtId: '081',
    courtName: 'Southern District of New York',
    divisionCode: '081',
    courtDivisionName: 'Manhattan',
    chapter: '7',
    reason: 'no-appointment',
    status: 'pending',
    taskDate: '2026-11-02T00:00:00.000Z',
    caseCount: 1,
  },
];

const trusteeAppointmentVerificationDetailsById: Record<
  string,
  TrusteeAppointmentVerificationDetail
> = {
  'appointment-task-1': {
    id: 'appointment-task-1',
    documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
    taskType: 'trustee-appointment',
    trusteeId: 'trustee-1',
    trusteeName: 'Jane Smith',
    courtId: '081',
    courtName: 'Southern District of New York',
    divisionCode: '081',
    courtDivisionName: 'Manhattan',
    chapter: '7',
    reason: 'no-appointment',
    status: 'pending',
    caseIds: ['081-24-00001'],
    createdOn: '2026-11-01T00:00:00.000Z',
    createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
    updatedOn: '2026-11-01T00:00:00.000Z',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    appointments: [
      {
        id: 'appointment-1',
        trusteeId: 'trustee-1',
        chapter: '13',
        appointmentType: 'standing',
        courtId: '081',
        divisionCodes: ['082'],
        appointedDate: '2020-01-01',
        status: 'active',
        effectiveDate: '2020-01-01',
        courtName: 'Southern District of New York',
        createdOn: '2020-01-01T00:00:00.000Z',
        createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
        updatedOn: '2020-01-01T00:00:00.000Z',
        updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
        agreement: {
          matchesCourt: true,
          matchesDivision: false,
          matchesChapter: false,
          isActive: true,
          score: 2,
        },
      },
    ],
  },
  'appointment-task-2': {
    id: 'appointment-task-2',
    documentType: 'TRUSTEE_APPOINTMENT_VERIFICATION',
    taskType: 'trustee-appointment',
    trusteeId: 'trustee-2',
    trusteeName: 'Robert Jones',
    courtId: '081',
    courtName: 'Southern District of New York',
    divisionCode: '081',
    courtDivisionName: 'Manhattan',
    chapter: '7',
    reason: 'no-appointment',
    status: 'pending',
    caseIds: ['081-24-00002'],
    createdOn: '2026-11-02T00:00:00.000Z',
    createdBy: { id: 'SYSTEM', name: 'SYSTEM' },
    updatedOn: '2026-11-02T00:00:00.000Z',
    updatedBy: { id: 'SYSTEM', name: 'SYSTEM' },
    appointments: [],
  },
};

const orders = [
  {
    debtor: {
      name: 'Crystal Bashirian-Von',
      address1: '5634 W Market Street',
      address2: 'Suite 264',
      address3: 'suite 100',
      cityStateZipCountry: 'South Dandre, WV, 12740, US',
      phone: '743-723-8781 x29927',
      extension: '901842',
      email: 'Rudolph.Waelchi@yahoo.com',
    },
    officeName: 'Harrisburg',
    officeCode: '1',
    courtId: '0314',
    courtName: 'Middle District of Pennsylvania',
    courtDivisionCode: '141',
    courtDivisionName: 'Harrisburg',
    groupDesignator: 'HA',
    regionId: '3',
    regionName: 'PHILADELPHIA',
    state: 'PA',
    dxtrId: '0',
    caseId: '141-99-08978',
    chapter: '12',
    caseTitle: 'Olive Lowe',
    dateFiled: '2022-06-15',
    debtorTypeCode: 'CB',
    debtorTypeLabel: 'Corporate Business',
    id: 'guid-0',
    taskType: 'transfer',
    orderDate: '2024-01-01',
    taskDate: '2024-01-01',
    status: 'pending',
    docketEntries: [
      {
        sequenceNumber: 1,
        documentNumber: 1,
        dateFiled: '2024-11-30',
        summaryText: 'Utroque comes tunc.',
        fullText:
          'Suppellex ducimus alveus credo spes. Una viridis candidus tenus demonstro. Amitto velum tamdiu.',
        documents: [
          {
            fileUri: '001-24-00001-1-0.pdf',
            fileSize: 49827,
            fileLabel: '0',
          },
          {
            fileUri: '001-24-00001-1-1.pdf',
            fileSize: 34947,
            fileLabel: '1',
          },
          {
            fileUri: '001-24-00001-1-2.pdf',
            fileSize: 889610,
            fileLabel: '2',
          },
        ],
      },
    ],
    docketSuggestedCaseNumber: '99-55047',
  },
  {
    debtor: {
      name: 'Dr. Dallas Koch MD',
      address1: '91060 Vivienne Ford',
      address2: 'Apt. 605',
      address3: 'suite 100',
      cityStateZipCountry: 'Hertashire, GA, 06032, US',
      phone: '461.932.7633',
      extension: '508758',
      email: 'Duncan.Daniel@gmail.com',
    },
    officeName: 'Providence',
    officeCode: '1',
    courtId: '0103',
    courtName: 'District of Rhode Island',
    courtDivisionCode: '031',
    courtDivisionName: 'Providence',
    groupDesignator: 'PR',
    regionId: '1',
    regionName: 'BOSTON',
    state: 'RI',
    dxtrId: '0',
    caseId: '031-99-22811',
    chapter: '11',
    caseTitle: 'Mr. Toby Satterfield',
    dateFiled: '2023-10-17',
    debtorTypeCode: 'CB',
    debtorTypeLabel: 'Corporate Business',
    id: 'guid-1',
    taskType: 'transfer',
    orderDate: '2024-02-01',
    taskDate: '2024-02-01',
    status: 'approved',
    docketEntries: [
      {
        sequenceNumber: 1,
        documentNumber: 1,
        dateFiled: '2025-12-01',
        summaryText: 'Civis suppono tempore conforto.',
        fullText:
          'Cupressus verumtamen acsi crur sollicito carcer. Adimpleo ater ullam textus collum sufficio consequuntur corroboro. Deporto vulticulus dolorum voro argumentum sophismata conforto impedit ara.',
        documents: [
          {
            fileUri: '001-24-00001-1-0.pdf',
            fileSize: 789308,
            fileLabel: '0',
          },
          {
            fileUri: '001-24-00001-1-1.pdf',
            fileSize: 299136,
            fileLabel: '1',
          },
          {
            fileUri: '001-24-00001-1-2.pdf',
            fileSize: 316421,
            fileLabel: '2',
          },
          {
            fileUri: '001-24-00001-1-3.pdf',
            fileSize: 215724,
            fileLabel: '3',
          },
        ],
      },
    ],
    newCase: {
      debtor: {
        name: 'Garrett Hauck DVM',
        address1: '5237 Hilpert Park',
        address2: 'Apt. 892',
        address3: 'suite 100',
        cityStateZipCountry: 'Janickfield, MI, 61007-7325, US',
        phone: '1-551-783-6236 x362',
        extension: '859124',
        email: 'Moises3@hotmail.com',
      },
      officeName: 'Panama City',
      officeCode: '5',
      courtId: '1129',
      courtName: 'Northern District of Florida',
      courtDivisionCode: '295',
      courtDivisionName: 'Panama City',
      groupDesignator: 'TL',
      regionId: '21',
      regionName: 'ATLANTA',
      state: 'FL',
      dxtrId: '0',
      caseId: '295-99-09179',
      chapter: '12',
      caseTitle: 'Walter Hackett Jr.',
      dateFiled: '2026-03-01',
      debtorTypeCode: 'CB',
      debtorTypeLabel: 'Corporate Business',
    },
  },
  {
    debtor: {
      name: 'Jose Veum-Friesen',
      address1: '56532 10th Street',
      address2: 'Suite 993',
      address3: 'suite 100',
      cityStateZipCountry: 'Conroyton, TX, 97339, US',
      phone: '1-293-504-8562',
      extension: '697677',
      email: 'Allene_Harvey77@hotmail.com',
    },
    officeName: 'St. Joseph',
    officeCode: '5',
    courtId: '0866',
    courtName: 'Western District of Missouri',
    courtDivisionCode: '665',
    courtDivisionName: 'St. Joseph',
    groupDesignator: 'KC',
    regionId: '13',
    regionName: 'KANSAS CITY',
    state: 'MO',
    dxtrId: '0',
    caseId: '665-99-94418',
    chapter: '12',
    caseTitle: 'Jason Schumm',
    dateFiled: '2023-08-16',
    debtorTypeCode: 'CB',
    debtorTypeLabel: 'Corporate Business',
    id: 'guid-2',
    taskType: 'transfer',
    orderDate: '2024-03-01',
    taskDate: '2024-03-01',
    status: 'rejected',
    docketEntries: [
      {
        sequenceNumber: 1,
        documentNumber: 1,
        dateFiled: '2026-05-27',
        summaryText: 'Bibo condico utrimque ascit deleo verto thorax.',
        fullText:
          'Theca virgo cinis vero sunt pariatur provident compello deleniti hic. Acerbitas cruentus demoror celo aequitas. Rem omnis in bellum decens sono totus dolore deludo calculus.',
        documents: [],
      },
    ],
    docketSuggestedCaseNumber: '99-26581',
    reason: 'Quaerat torrens appositus. Laborum verus tergeo adopto.',
  },
  {
    consolidationId: '6daf4350-b10f-448f-8846-9d8941bc8400',
    consolidationType: 'administrative',
    courtName: 'Eastern District of Washington',
    id: 'guid-3',
    taskType: 'consolidation',
    orderDate: '2024-04-01',
    taskDate: '2024-04-01',
    status: 'pending',
    courtDivisionCode: '802',
    jobId: 5228532703238990,
    memberCases: [
      {
        debtor: {
          name: 'Kerry Marvin III',
          address1: '7728 Spinka Knolls',
          address2: 'Suite 942',
          address3: 'suite 100',
          cityStateZipCountry: 'Bettieland, MN, 08989-2150, US',
          phone: '(747) 816-6571',
          email: 'Hiram_Douglas34@hotmail.com',
        },
        officeName: 'Lubbock',
        officeCode: '5',
        courtId: '0539',
        courtName: 'Northern District of Texas',
        courtDivisionCode: '395',
        courtDivisionName: 'Lubbock',
        groupDesignator: 'DA',
        regionId: '6',
        regionName: 'DALLAS',
        state: 'TX',
        dxtrId: '0',
        caseId: '395-99-73260',
        chapter: '11',
        caseTitle: 'Ismael Runte',
        dateFiled: '2024-01-29',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-3',
        orderDate: '2024-04-01',
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2025-12-07',
            summaryText: 'Color volup adsidue statua acceptus civis cohibeo autem tenus.',
            fullText:
              'Laboriosam civitas paens comitatus antepono conculco vobis ascit. Clementia accusamus amo deputo. Denuo constans via capitulus temporibus doloribus tergum ceno valetudo optio.',
            documents: [
              {
                fileUri: '001-24-00001-1-0.pdf',
                fileSize: 178695,
                fileLabel: '0',
              },
              {
                fileUri: '001-24-00001-1-1.pdf',
                fileSize: 454289,
                fileLabel: '1',
              },
              {
                fileUri: '001-24-00001-1-2.pdf',
                fileSize: 64441,
                fileLabel: '2',
              },
            ],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-91867',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-06501',
            userId: 'guid-30156',
            name: 'Jackie Kulas',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-34247',
              name: 'Marie Muller',
            },
          },
        ],
        associations: [],
      },
      {
        debtor: {
          name: 'Wilson West',
          address1: '84931 Dovie Gardens',
          address2: 'Suite 436',
          address3: 'suite 100',
          cityStateZipCountry: 'East Keltonview, AK, 41394, US',
          phone: '733-534-0165 x3625',
          extension: '672319',
          email: 'Mireya_Moen80@hotmail.com',
        },
        officeName: 'Dallas',
        officeCode: '3',
        courtId: '0539',
        courtName: 'Northern District of Texas',
        courtDivisionCode: '393',
        courtDivisionName: 'Dallas',
        groupDesignator: 'DA',
        regionId: '6',
        regionName: 'DALLAS',
        state: 'TX',
        dxtrId: '0',
        caseId: '393-99-29163',
        chapter: '12',
        caseTitle: 'Henry Marks',
        dateFiled: '2024-10-31',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-3',
        orderDate: '2024-04-01',
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2026-03-28',
            summaryText: 'Usque subvenio labore bonus assumenda spargo eligendi.',
            fullText:
              'Quas candidus maxime. Pecco conventus vapulus dicta. Spiritus catena subvenio sodalitas blanditiis.',
            documents: [
              {
                fileUri: '001-24-00001-1-0.pdf',
                fileSize: 71111,
                fileLabel: '0',
              },
              {
                fileUri: '001-24-00001-1-1.pdf',
                fileSize: 261197,
                fileLabel: '1',
              },
            ],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-24646',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-92627',
            userId: 'guid-28526',
            name: 'Sonya Ratke',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-59277',
              name: 'Joann Volkman',
            },
          },
        ],
        associations: [],
      },
    ],
  },
  {
    consolidationId: '6f704ddd-9bf4-4e86-869d-416d006ad086',
    consolidationType: 'administrative',
    courtName: 'Southern District of Florida',
    id: 'guid-4',
    taskType: 'consolidation',
    orderDate: '2024-05-01',
    taskDate: '2024-05-01',
    status: 'approved',
    courtDivisionCode: '310',
    jobId: 2015447520064332,
    memberCases: [
      {
        debtor: {
          name: 'Arlene Goodwin',
          address1: '352 Aufderhar Dam',
          address2: 'Suite 970',
          address3: 'suite 100',
          cityStateZipCountry: 'New Keonfurt, IL, 64091, US',
          phone: '(976) 601-6247 x023',
          extension: '295021',
          email: 'Rene_Breitenberg7@yahoo.com',
        },
        officeName: 'Huntington',
        officeCode: '3',
        courtId: '0425',
        courtName: 'Southern District of West Virginia',
        courtDivisionCode: '253',
        courtDivisionName: 'Huntington',
        groupDesignator: 'CT',
        regionId: '4',
        regionName: 'COLUMBIA',
        state: 'WV',
        dxtrId: '0',
        caseId: '253-99-66444',
        chapter: '9',
        caseTitle: 'Colin Bernier Sr.',
        dateFiled: '2026-02-22',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-4',
        orderDate: '2024-05-01',
        status: 'approved',
        leadCase: {
          debtor: {
            name: 'Dave Wintheiser',
            address1: '857 Terrell Mall',
            address2: 'Apt. 752',
            address3: 'suite 100',
            cityStateZipCountry: 'Woodbury, UT, 13173, US',
            phone: '1-234-583-5585',
            extension: '549450',
            email: 'Reggie_Skiles46@gmail.com',
          },
          officeName: 'Columbus',
          officeCode: '4',
          courtId: '113G',
          courtName: 'Middle District of Georgia',
          courtDivisionCode: '334',
          courtDivisionName: 'Columbus',
          groupDesignator: 'MC',
          regionId: '21',
          regionName: 'ATLANTA',
          state: 'GA',
          dxtrId: '0',
          caseId: '999-99-00001',
          chapter: '12',
          caseTitle: 'Candace West-Barrows',
          dateFiled: '2025-03-30',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
        },
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2026-06-18',
            summaryText: 'Aurum vinitor aetas.',
            fullText:
              'Artificiose depulso compono assumenda. Stabilis arma nisi nam vesco cibo paulatim testimonium aestus. Clam creber subnecto aduro facilis valetudo cerno causa.',
            documents: [],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-97385',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-18487',
            userId: 'guid-95456',
            name: 'Kerry Jerde-Beer',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-75157',
              name: 'Sammy Dare',
            },
          },
        ],
        associations: [],
      },
      {
        debtor: {
          name: 'Luther Baumbach',
          address1: "280 St John's Road",
          address2: 'Apt. 440',
          address3: 'suite 100',
          cityStateZipCountry: 'Labadiefurt, NJ, 98920, US',
          phone: '710.512.6537',
          email: 'Eleonore_Roob62@gmail.com',
        },
        officeName: 'GTF',
        officeCode: '4',
        courtId: '0977',
        courtName: 'District of Montana',
        courtDivisionCode: '774',
        courtDivisionName: 'GTF',
        groupDesignator: 'GF',
        regionId: '18',
        regionName: 'SEATTLE',
        state: 'MT',
        dxtrId: '0',
        caseId: '774-99-11477',
        chapter: '12',
        caseTitle: 'Albert Moen',
        dateFiled: '2025-01-16',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-4',
        orderDate: '2024-05-01',
        status: 'approved',
        leadCase: {
          debtor: {
            name: 'Dave Wintheiser',
            address1: '857 Terrell Mall',
            address2: 'Apt. 752',
            address3: 'suite 100',
            cityStateZipCountry: 'Woodbury, UT, 13173, US',
            phone: '1-234-583-5585',
            extension: '549450',
            email: 'Reggie_Skiles46@gmail.com',
          },
          officeName: 'Columbus',
          officeCode: '4',
          courtId: '113G',
          courtName: 'Middle District of Georgia',
          courtDivisionCode: '334',
          courtDivisionName: 'Columbus',
          groupDesignator: 'MC',
          regionId: '21',
          regionName: 'ATLANTA',
          state: 'GA',
          dxtrId: '0',
          caseId: '999-99-00001',
          chapter: '12',
          caseTitle: 'Candace West-Barrows',
          dateFiled: '2025-03-30',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
        },
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2024-07-26',
            summaryText: 'Decens tunc cunabula valetudo tempora timor textilis corrumpo.',
            fullText:
              'Assentator caterva illo natus censura earum. Volup amplitudo crux at allatus via candidus cuius. Deduco ter caelum copiose urbanus tremo.',
            documents: [
              {
                fileUri: '001-24-00001-1-0.pdf',
                fileSize: 471249,
                fileLabel: '0',
              },
              {
                fileUri: '001-24-00001-1-1.pdf',
                fileSize: 424182,
                fileLabel: '1',
              },
            ],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-90692',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-97384',
            userId: 'guid-85449',
            name: 'Rickey Kohler',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-18719',
              name: 'Geraldine Lemke',
            },
          },
        ],
        associations: [],
      },
    ],
    leadCase: {
      debtor: {
        name: 'Dave Wintheiser',
        address1: '857 Terrell Mall',
        address2: 'Apt. 752',
        address3: 'suite 100',
        cityStateZipCountry: 'Woodbury, UT, 13173, US',
        phone: '1-234-583-5585',
        extension: '549450',
        email: 'Reggie_Skiles46@gmail.com',
      },
      officeName: 'Columbus',
      officeCode: '4',
      courtId: '113G',
      courtName: 'Middle District of Georgia',
      courtDivisionCode: '334',
      courtDivisionName: 'Columbus',
      groupDesignator: 'MC',
      regionId: '21',
      regionName: 'ATLANTA',
      state: 'GA',
      dxtrId: '0',
      caseId: '999-99-00001',
      chapter: '12',
      caseTitle: 'Candace West-Barrows',
      dateFiled: '2025-03-30',
      debtorTypeCode: 'CB',
      debtorTypeLabel: 'Corporate Business',
    },
  },
  {
    consolidationId: 'efabf5be-5fa1-480b-9762-e2024acbf7db',
    consolidationType: 'administrative',
    courtName: 'Eastern District of Pennsylvania',
    id: 'guid-5',
    taskType: 'consolidation',
    orderDate: '2024-06-01',
    taskDate: '2024-06-01',
    status: 'rejected',
    courtDivisionCode: '132',
    jobId: 2857091012849403,
    memberCases: [
      {
        debtor: {
          name: 'Devin Herman',
          address1: '658 Heron Close',
          address2: 'Suite 210',
          address3: 'suite 100',
          cityStateZipCountry: 'Port Jaylin, IN, 25745-3470, US',
          phone: '(305) 255-3573 x15534',
          extension: '824355',
          email: 'Quincy.Hudson8@hotmail.com',
        },
        officeName: 'West Palm Beach',
        officeCode: '9',
        courtId: '113C',
        courtName: 'Southern District of Florida',
        courtDivisionCode: '319',
        courtDivisionName: 'West Palm Beach',
        groupDesignator: 'MM',
        regionId: '21',
        regionName: 'ATLANTA',
        state: 'FL',
        dxtrId: '0',
        caseId: '319-99-34361',
        chapter: '12',
        caseTitle: 'Christie Hodkiewicz Jr.',
        dateFiled: '2026-06-04',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-5',
        orderDate: '2024-06-01',
        status: 'rejected',
        reason: 'This is a rejection reason.',
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2025-05-25',
            summaryText: 'Vulnero claustrum sto ipsam stabilis solio.',
            fullText:
              'Defessus distinctio audeo patior taceo curtus. Aeneus utrimque spiritus delinquo fugiat. Arx cruciamentum statua celebrer vulpes tibi vilitas ulterius.',
            documents: [
              {
                fileUri: '001-24-00001-1-0.pdf',
                fileSize: 103039,
                fileLabel: '0',
              },
            ],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-99410',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-74547',
            userId: 'guid-68483',
            name: 'Kim Jacobs',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-60817',
              name: 'Sam Quitzon Jr.',
            },
          },
        ],
        associations: [],
      },
      {
        debtor: {
          name: 'Salvatore Wolff',
          address1: '3505 Frami Common',
          address2: 'Suite 966',
          address3: 'suite 100',
          cityStateZipCountry: 'Fort Conorburgh, AL, 10154-2661, US',
          phone: '1-438-468-3929 x82799',
          extension: '751771',
          email: 'Ashlynn_Gerhold58@yahoo.com',
        },
        officeName: 'Waycross',
        officeCode: '5',
        courtId: '113J',
        courtName: 'Southern District of Georgia',
        courtDivisionCode: '345',
        courtDivisionName: 'Waycross',
        groupDesignator: 'SV',
        regionId: '21',
        regionName: 'ATLANTA',
        state: 'GA',
        dxtrId: '0',
        caseId: '345-99-84621',
        chapter: '9',
        caseTitle: 'Eddie Hudson',
        dateFiled: '2024-11-28',
        debtorTypeCode: 'CB',
        debtorTypeLabel: 'Corporate Business',
        id: 'guid-5',
        orderDate: '2024-06-01',
        status: 'rejected',
        reason: 'This is a rejection reason.',
        docketEntries: [
          {
            sequenceNumber: 1,
            documentNumber: 1,
            dateFiled: '2026-04-25',
            summaryText: 'Tamquam calamitas crinis amet suspendo clibanus.',
            fullText:
              'Vesper caritas suppellex perspiciatis thema tibi tego. Theca turba cruciamentum studio. Ad denuncio animi ciminatio caecus compono tempora supra.',
            documents: [
              {
                fileUri: '001-24-00001-1-0.pdf',
                fileSize: 97125,
                fileLabel: '0',
              },
              {
                fileUri: '001-24-00001-1-1.pdf',
                fileSize: 956952,
                fileLabel: '1',
              },
              {
                fileUri: '001-24-00001-1-2.pdf',
                fileSize: 510546,
                fileLabel: '2',
              },
              {
                fileUri: '001-24-00001-1-3.pdf',
                fileSize: 317223,
                fileLabel: '3',
              },
            ],
          },
        ],
        attorneyAssignments: [
          {
            id: 'guid-33111',
            documentType: 'ASSIGNMENT',
            caseId: '999-99-06865',
            userId: 'guid-71361',
            name: 'Omar Marquardt V',
            role: 'TrialAttorney',
            assignedOn: '2023-01-29',
            unassignedOn: '2023-02-26',
            updatedOn: '2023-02-26',
            updatedBy: {
              id: 'guid-24547',
              name: 'Alice Bednar',
            },
          },
        ],
        associations: [],
      },
    ],
    reason: 'This is a rejection reason.',
  },
];

async function post<T = unknown>(
  path: string,
  body: object,
  _options: ObjectKeyVal,
): Promise<ResponseBody<T>> {
  if (path.match(/\/cases/)) {
    const searchRequest = body as CasesSearchPredicate;
    const _actions = [
      { actionName: 'manage assignments', method: 'POST', path: '/case-assignments/${caseId}' },
    ];
    const caseNumber = searchRequest ? searchRequest.caseNumber : '';
    const response: ResponseBody<unknown> = {
      data: [],
    };
    if (caseNumber === '99-99999') {
      throw new Error('api error');
    } else if (caseNumber === '00-00000') {
      response.data = [
        {
          officeName: 'Santa Ana',
          officeCode: '8',
          courtId: '0973',
          courtName: 'Central District of California',
          courtDivisionCode: '738',
          courtDivisionName: 'Santa Ana',
          groupDesignator: 'SA',
          regionId: '16',
          regionName: 'LOS ANGELES',
          state: 'CA',
          dxtrId: '0',
          caseId: `011-${caseNumber}`,
          chapter: '15',
          caseTitle: 'Test Debtor',
          dateFiled: '2024-01-01',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
        },
      ];
    } else if (caseNumber === '11-00000') {
      response.data = [];
    } else {
      response.data = [
        {
          officeName: 'Santa Ana',
          officeCode: '8',
          courtId: '0973',
          courtName: 'Central District of California',
          courtDivisionCode: '738',
          courtDivisionName: 'Santa Ana',
          groupDesignator: 'SA',
          regionId: '16',
          regionName: 'LOS ANGELES',
          state: 'CA',
          dxtrId: '0',
          caseId: `011-${caseNumber ?? randomCaseNumber()}`,
          chapter: '15',
          caseTitle: 'Test Debtor 1',
          dateFiled: '2024-01-01',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
          _actions,
        },
        {
          officeName: 'Eugene',
          officeCode: '3',
          courtId: '0979',
          courtName: 'District of Oregon',
          courtDivisionCode: '793',
          courtDivisionName: 'Eugene',
          groupDesignator: 'PO',
          regionId: '18',
          regionName: 'SEATTLE',
          state: 'OR',
          dxtrId: '0',
          caseId: `070-${caseNumber ?? randomCaseNumber()}`,
          chapter: '11',
          caseTitle: 'Test Debtor 2',
          dateFiled: '2024-02-01',
          debtorTypeCode: 'IC',
          debtorTypeLabel: 'Individual Consumer',
          _actions,
        },
        {
          officeName: 'Philadelphia',
          officeCode: '2',
          courtId: '0313',
          courtName: 'Eastern District of Pennsylvania',
          courtDivisionCode: '132',
          courtDivisionName: 'Philadelphia',
          groupDesignator: 'PH',
          regionId: '3',
          regionName: 'PHILADELPHIA',
          state: 'PA',
          dxtrId: '0',
          caseId: `132-${caseNumber ?? randomCaseNumber()}`,
          chapter: '7',
          caseTitle: 'Test Debtor 3',
          dateFiled: '2024-03-01',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
          _actions,
        },
        {
          officeName: 'Miami',
          officeCode: '1',
          courtId: '113C',
          courtName: 'Southern District of Florida',
          courtDivisionCode: '311',
          courtDivisionName: 'Miami',
          groupDesignator: 'MM',
          regionId: '21',
          regionName: 'ATLANTA',
          state: 'FL',
          dxtrId: '0',
          caseId: `3E1-${caseNumber ?? randomCaseNumber()}`,
          chapter: '13',
          caseTitle: 'Test Debtor 4',
          dateFiled: '2022-04-01',
          closedDate: '2023-04-01',
          debtorTypeCode: 'IC',
          debtorTypeLabel: 'Individual Consumer',
          _actions,
        },
        {
          officeName: 'Newark',
          officeCode: '1',
          courtId: '0312',
          courtName: 'District of New Jersey',
          courtDivisionCode: '121',
          courtDivisionName: 'Newark',
          groupDesignator: 'NW',
          regionId: '2',
          regionName: 'NEW YORK',
          state: 'NJ',
          dxtrId: '0',
          caseId: `256-${caseNumber ?? randomCaseNumber()}`,
          chapter: '12',
          caseTitle: 'Test Debtor 5',
          dateFiled: '2022-05-01',
          closedDate: '2023-05-01',
          debtorTypeCode: 'CB',
          debtorTypeLabel: 'Corporate Business',
          _actions,
        },
      ];
    }
    if (searchRequest?.excludeClosedCases === true) {
      const allData = response.data as Array<{ closedDate?: string }>;
      const closedCount = allData.filter((c) => !!c.closedDate).length;
      const openCases = allData.filter((c) => !c.closedDate);
      response.data = openCases;
      const updatedCount = openCases.length;
      if (searchRequest.caseNumber) {
        response.pagination = {
          count: updatedCount,
          limit: searchRequest.limit ?? 25,
          currentPage: 1,
          closedCasesCount: closedCount,
        } as CasesPagination;
      } else if (response.pagination) {
        response.pagination = {
          ...response.pagination,
          count: updatedCount,
          closedCasesCount: closedCount,
        } as CasesPagination;
      } else {
        response.pagination = {
          count: updatedCount,
          limit: searchRequest.limit ?? 25,
          currentPage: 1,
          closedCasesCount: closedCount,
        } as CasesPagination;
      }
    }
    if (searchRequest?.chapters && searchRequest.chapters.length > 0) {
      response.data = (response.data as Array<{ chapter: string }>).filter((c) =>
        searchRequest.chapters!.includes(c.chapter),
      );
    }
    if (searchRequest?.debtorName) {
      const query = searchRequest.debtorName.toLowerCase();
      response.data = (response.data as Array<{ caseTitle: string }>).filter((c) =>
        c.caseTitle.toLowerCase().includes(query),
      );
    }
    return response as ResponseBody<T>;
  } else if (path.match(/^\/trustees$/)) {
    const input = body as TrusteeInput;
    const created: Trustee = {
      ...input,
      id: randomId(),
      trusteeId: randomId(),
      createdBy: { id: 'user-1', name: 'Mock User' },
      createdOn: new Date().toISOString(),
      lastUpdatedBy: { id: 'user-1', name: 'Mock User' },
      lastUpdatedOn: new Date().toISOString(),
      updatedBy: { id: 'user-1', name: 'Mock User' },
      updatedOn: new Date().toISOString(),
    } as unknown as Trustee;
    return { data: created } as ResponseBody<T>;
  } else {
    throw new Error();
  }
}

async function get<T = unknown>(path: string): Promise<ResponseBody<T>> {
  let response: ResponseBody<unknown>;
  if (path.match(/\/cases\/123-12-12345\/docket/)) {
    throw new Error();
  } else if (path.match(/\/cases\/001-77-77777\/summary/)) {
    throw new Error('Case summary not found for the case ID.');
  } else if (path.match(/\/cases\/999-99-00001\/associated/)) {
    response = {
      data: consolidation,
    };
  } else if (path.match(/\/cases\/999-99-00001\/docket/)) {
    response = {
      data: [],
    };
  } else if (path.match(/\/cases\/[A-Z\d-]+\/docket/)) {
    response = {
      data: caseDocketEntries,
    };
  } else if (path.match(/\/cases\/[A-Z\d-]+\/notes/)) {
    response = {
      data: resourceActionCaseNotes,
    };
  } else if (path.match(/\/cases\/[A-Z\d-]+\/summary/i)) {
    response = {
      data: caseDetails,
    };
  } else if (path.match(/\/cases\/[A-Z\d-]+\/associated/)) {
    response = {
      data: [],
    };
  } else if (path.match(/\/cases\/[A-Z\d-]+/)) {
    response = {
      data: caseDetails,
    };
  } else if (path.match(/\/dev-tools\/privileged-identity\/groups/)) {
    response = {
      data: {
        roles: [],
        offices: [],
      },
    };
  } else if (path.match(/\/dev-tools\/case-appointment-source/)) {
    response = {
      data: mockedCaseAppointmentSources(),
    };
  } else if (path.match(/\/orders-suggestions\/[A-Z\d-]+/)) {
    response = {
      data: [caseDetails],
    };
  } else if (path.match(/\/trustee-appointment-verification\/(.+)/)) {
    const id = path.match(/\/trustee-appointment-verification\/(.+)/)![1];
    response = {
      data: trusteeAppointmentVerificationDetailsById[id],
    };
  } else if (path.match(/\/trustee-appointment-verification/)) {
    response = {
      data: trusteeAppointmentVerifications,
    };
  } else if (path.match(/\/trustee-match-verification\/(.+)/)) {
    const id = path.match(/\/trustee-match-verification\/(.+)/)![1];
    response = {
      data: trusteeMatchVerificationDetailsById[id] ?? trusteeMatchVerificationDetail,
    };
  } else if (path.match(/\/trustee-match-verification/)) {
    response = {
      data: trusteeMatchVerificationOrders,
    };
  } else if (path.match(/\/orders/)) {
    response = {
      data: orders,
    };
  } else if (path.match(/\/offices\/.*\/assignees/)) {
    response = {
      data: [
        {
          id: 'guid-07698',
          name: 'Mrs. Janice Mante',
        },
        {
          id: 'guid-35689',
          name: 'Georgia Hartmann-Green',
        },
        {
          id: 'guid-11037',
          name: 'Elena Sporer',
        },
        {
          id: 'guid-30601',
          name: 'Debra Roberts',
        },
        {
          id: 'guid-45103',
          name: 'Gretchen Gleason',
        },
      ],
    };
  } else if (path.match(/\/offices/)) {
    response = {
      data: MOCKED_USTP_OFFICES_ARRAY,
    };
  } else if (path.match(/\/courts/)) {
    response = {
      data: courts,
    };
  } else if (path.match(/\/trustees\/[A-Z\d-]+\/notes/i)) {
    response = {
      data: resourceActionTrusteeNotes,
    };
  } else if (path.match(/\/trustees\/[A-Z\d-]+/i)) {
    response = {
      data: {
        id: '79423bc7-a086-47f1-adb4-f66bdcdee74a',
        trusteeId: 'ab6b007b-deb3-4f88-b376-0f3786ce75d3',
        updatedOn: '2025-11-05T11:24:27.700Z',
        updatedBy: {
          id: 'guid-88076',
          name: 'Elizabeth Grady',
        },
        name: 'Jeffery Roberts',
        public: {
          phone: {
            number: '599-900-2822',
          },
          email: 'Turner92@yahoo.com',
          address: {
            address1: '64045 Dare Mews',
            address2: 'Suite 470',
            address3: '',
            city: 'Makaylaberg',
            state: 'TN',
            zipCode: '97087',
            countryCode: 'US',
          },
        },
        staff: [
          {
            id: 'staff-001',
            trusteeId: 'ab6b007b-deb3-4f88-b376-0f3786ce75d3',
            name: 'Test Staff One',
            title: 'Senior Staff',
            contact: {
              address: {
                address1: '123 Main St',
                city: 'Test City',
                state: 'NY',
                zipCode: '10001',
                countryCode: 'US' as const,
              },
              phone: { number: '555-123-4567' },
              email: 'staff1@example.com',
            },
            updatedBy: { id: 'user-1', name: 'Admin User' },
            updatedOn: '2025-01-01T00:00:00.000Z',
          },
          {
            id: 'staff-002',
            trusteeId: 'ab6b007b-deb3-4f88-b376-0f3786ce75d3',
            name: 'Test Staff Two',
            title: 'Junior Staff',
            contact: {
              address: {
                address1: '456 Oak Ave',
                city: 'Another City',
                state: 'CA',
                zipCode: '90001',
                countryCode: 'US' as const,
              },
              phone: { number: '555-987-6543' },
              email: 'staff2@example.com',
            },
            updatedBy: { id: 'user-1', name: 'Admin User' },
            updatedOn: '2025-01-02T00:00:00.000Z',
          },
        ],
      },
    };
  } else if (path.match(/\/trustees/)) {
    response = {
      data: [
        {
          id: 'trustee-001',
          trusteeId: 'trustee-001',
          name: 'John Doe',
          firstName: 'John',
          lastName: 'Doe',
          updatedOn: '2025-01-01T00:00:00.000Z',
          updatedBy: {
            id: 'user-1',
            name: 'Mock User',
          },
          legacy: {
            address1: '8904 Marquardt Keys',
            address2: 'Apt. 284',
            address3: 'suite 100',
            cityStateZipCountry: 'Margate, CT, 85948-6281, US',
            phone: '(694) 876-7057 x45546',
            email: 'Maurice.Windler@gmail.com',
          },
          appointments: [
            {
              id: 'appt-001',
              trusteeId: 'trustee-001',
              chapter: '7',
              appointmentType: 'panel',
              courtId: '097-',
              courtName: 'District of Alaska',
              divisionCode: '730',
              courtDivisionName: 'Anchorage',
              appointedDate: '2020-01-01',
              status: 'active',
              effectiveDate: '2020-01-01',
              updatedOn: '2025-01-01T00:00:00.000Z',
              updatedBy: { id: 'user-1', name: 'Mock User' },
            },
          ],
        },
        {
          id: 'trustee-002',
          trusteeId: 'trustee-002',
          name: 'Jane Smith',
          firstName: 'Jane',
          lastName: 'Smith',
          updatedOn: '2025-01-01T00:00:00.000Z',
          updatedBy: {
            id: 'user-1',
            name: 'Mock User',
          },
          legacy: {
            address1: '18098 Kitty Canyon',
            address2: 'Suite 449',
            address3: 'suite 100',
            cityStateZipCountry: 'Johnscester, ME, 83363, US',
            phone: '963-363-4964 x4002',
            email: 'Arnaldo_Runolfsson@yahoo.com',
          },
          appointments: [
            {
              id: 'appt-002',
              trusteeId: 'trustee-002',
              chapter: '13',
              appointmentType: 'standing',
              courtId: '097-',
              courtName: 'District of Alaska',
              divisionCode: '710',
              courtDivisionName: 'Juneau',
              appointedDate: '2019-06-01',
              status: 'active',
              effectiveDate: '2019-06-01',
              updatedOn: '2025-01-01T00:00:00.000Z',
              updatedBy: { id: 'user-1', name: 'Mock User' },
            },
          ],
        },
        {
          id: 'trustee-003',
          trusteeId: 'trustee-003',
          name: 'Bob Johnson',
          firstName: 'Bob',
          lastName: 'Johnson',
          updatedOn: '2025-01-01T00:00:00.000Z',
          updatedBy: {
            id: 'user-1',
            name: 'Mock User',
          },
          legacy: {
            address1: '68622 Judd Highway',
            address2: 'Suite 147',
            address3: 'suite 100',
            cityStateZipCountry: 'Urbanworth, CT, 12981, US',
            phone: '(203) 424-9970',
            email: 'Lawrence_Auer9@hotmail.com',
          },
          appointments: [
            {
              id: 'appt-003',
              trusteeId: 'trustee-003',
              chapter: '7',
              appointmentType: 'panel',
              courtId: '097-',
              courtName: 'District of Alaska',
              divisionCode: '720',
              courtDivisionName: 'Nome',
              appointedDate: '2021-03-15',
              status: 'active',
              effectiveDate: '2021-03-15',
              updatedOn: '2025-01-01T00:00:00.000Z',
              updatedBy: { id: 'user-1', name: 'Mock User' },
            },
          ],
        },
      ],
    };
  } else if (path.match(/\/me/)) {
    response = {
      data: {
        user: {
          id: '==MOCKUSER=user@fake.com==',
          name: "Martha's Son",
          roles: [
            'PrivilegedIdentityUser',
            'SuperUser',
            'CaseAssignmentManager',
            'TrialAttorney',
            'DataVerifier',
            'TrusteeAdmin',
            'Auditor',
            'Paralegal',
          ],
          offices: [
            {
              officeCode: 'USTP_CAMS_Region_18_Office_Seattle',
              idpGroupName: 'USTP CAMS Region 18 Office Seattle',
              officeName: 'Seattle',
              groups: [
                {
                  groupDesignator: 'SE',
                  divisions: [
                    {
                      divisionCode: '812',
                      court: {
                        courtId: '0981',
                        courtName: 'Western District of Washington',
                        state: 'WA',
                      },
                      courtOffice: {
                        courtOfficeCode: '2',
                        courtOfficeName: 'Seattle',
                      },
                    },
                    {
                      divisionCode: '813',
                      court: {
                        courtId: '0981',
                        courtName: 'Western District of Washington',
                        state: 'WA',
                      },
                      courtOffice: {
                        courtOfficeCode: '3',
                        courtOfficeName: 'Tacoma',
                      },
                    },
                  ],
                },
                {
                  groupDesignator: 'AK',
                  divisions: [
                    {
                      divisionCode: '710',
                      court: {
                        courtId: '097-',
                        courtName: 'District of Alaska',
                        state: 'AK',
                      },
                      courtOffice: {
                        courtOfficeCode: '1',
                        courtOfficeName: 'Juneau',
                      },
                    },
                    {
                      divisionCode: '720',
                      court: {
                        courtId: '097-',
                        courtName: 'District of Alaska',
                        state: 'AK',
                      },
                      courtOffice: {
                        courtOfficeCode: '2',
                        courtOfficeName: 'Nome',
                      },
                    },
                    {
                      divisionCode: '730',
                      court: {
                        courtId: '097-',
                        courtName: 'District of Alaska',
                        state: 'AK',
                      },
                      courtOffice: {
                        courtOfficeCode: '3',
                        courtOfficeName: 'Anchorage',
                      },
                    },
                    {
                      divisionCode: '740',
                      court: {
                        courtId: '097-',
                        courtName: 'District of Alaska',
                        state: 'AK',
                      },
                      courtOffice: {
                        courtOfficeCode: '4',
                        courtOfficeName: 'Fairbanks',
                      },
                    },
                    {
                      divisionCode: '750',
                      court: {
                        courtId: '097-',
                        courtName: 'District of Alaska',
                        state: 'AK',
                      },
                      courtOffice: {
                        courtOfficeCode: '5',
                        courtOfficeName: 'Ketchikan',
                      },
                    },
                  ],
                },
              ],
              regionId: '18',
              regionName: 'SEATTLE',
            },
            {
              officeCode: 'USTP_CAMS_Region_3_Office_Wilmington',
              idpGroupName: 'USTP CAMS Region 3 Office Wilmington',
              officeName: 'Wilmington',
              groups: [
                {
                  groupDesignator: 'WL',
                  divisions: [
                    {
                      divisionCode: '111',
                      court: {
                        courtId: '0311',
                        courtName: 'District of Delaware',
                        state: 'DE',
                      },
                      courtOffice: {
                        courtOfficeCode: '1',
                        courtOfficeName: 'Delaware',
                      },
                    },
                  ],
                },
              ],
              regionId: '3',
              regionName: 'PHILADELPHIA',
            },
            {
              officeCode: 'USTP_CAMS_Region_2_Office_Manhattan',
              idpGroupName: 'USTP CAMS Region 2 Office Manhattan',
              officeName: 'Manhattan',
              groups: [
                {
                  groupDesignator: 'NY',
                  divisions: [
                    {
                      divisionCode: '081',
                      court: {
                        courtId: '0208',
                        courtName: 'Southern District of New York',
                        state: 'NY',
                      },
                      courtOffice: {
                        courtOfficeCode: '1',
                        courtOfficeName: 'Manhattan',
                      },
                    },
                    {
                      divisionCode: '087',
                      court: {
                        courtId: '0208',
                        courtName: 'Southern District of New York',
                        state: 'NY',
                      },
                      courtOffice: {
                        courtOfficeCode: '7',
                        courtOfficeName: 'White Plains',
                      },
                    },
                  ],
                },
              ],
              regionId: '2',
              regionName: 'NEW YORK',
            },
            {
              officeCode: 'USTP_CAMS_Region_2_Office_Buffalo',
              idpGroupName: 'USTP CAMS Region 2 Office Buffalo',
              officeName: 'Buffalo',
              groups: [
                {
                  groupDesignator: 'BU',
                  divisions: [
                    {
                      divisionCode: '091',
                      court: {
                        courtId: '0209',
                        courtName: 'Western District of New York',
                        state: 'NY',
                      },
                      courtOffice: {
                        courtOfficeCode: '1',
                        courtOfficeName: 'Buffalo',
                      },
                    },
                  ],
                },
              ],
              regionId: '2',
              regionName: 'NEW YORK',
            },
          ],
        },
        accessToken: generateMockJWT(),
        provider: 'mock',
        issuer: 'http://issuer/',
        expires: Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60, // 1 year from now
      },
    };
  } else if (path === '/staff') {
    response = {
      data: {
        [CamsRole.OversightAttorney]: [
          {
            id: 'guid-34537',
            name: 'Sophia Stracke',
            roles: [CamsRole.OversightAttorney],
          },
          {
            id: 'guid-44199',
            name: 'Shawn Cronin',
            roles: [CamsRole.OversightAttorney],
          },
          {
            id: 'guid-58647',
            name: 'Brad Cremin I',
            roles: [CamsRole.OversightAttorney],
          },
        ],
        [CamsRole.OversightAuditor]: [
          {
            id: 'guid-92805',
            name: 'Gilbert Conn',
            roles: [CamsRole.OversightAuditor],
          },
          {
            id: 'guid-28124',
            name: 'Angelica Collins',
            roles: [CamsRole.OversightAuditor],
          },
        ],
        [CamsRole.OversightParalegal]: [
          {
            id: 'guid-73451',
            name: 'Patricia Martinez',
            roles: [CamsRole.OversightParalegal],
          },
          {
            id: 'guid-61829',
            name: 'Robert Thompson',
            roles: [CamsRole.OversightParalegal],
          },
        ],
      },
    };
  } else if (path.match(/\/cases\/999-99-00001/)) {
    response = {
      data: {
        ...consolidationLeadCase,
        consolidation,
      },
    };
  } else {
    response = {
      data: {},
    };
  }

  return response as ResponseBody<T>;
}

async function patch<T = unknown>(
  _path: string,
  data: object,
  _options?: ObjectKeyVal,
): Promise<ResponseBody<T>> {
  const response = {
    data,
  };
  return response as ResponseBody<T>;
}

async function put<T = unknown>(
  _path: string,
  data: object,
  _options?: ObjectKeyVal,
): Promise<ResponseBody<T>> {
  const response = {
    data,
  };
  return response as ResponseBody<T>;
}

async function _delete<T = unknown>(_path: string): Promise<ResponseBody<T>> {
  const response = {
    data: null,
  };
  return response as ResponseBody<T>;
}

async function getOversightStaff(): Promise<ResponseBody<Record<OversightRoleType, Staff[]>>> {
  return get<Record<OversightRoleType, Staff[]>>('/staff');
}

async function getCaseDetail(caseId: string): Promise<ResponseBody<CaseDetail>> {
  return get<CaseDetail>(`/cases/${caseId}`);
}

async function getCaseDocket(caseId: string): Promise<ResponseBody<CaseDocket>> {
  return get<CaseDocket>(`/cases/${caseId}/docket`);
}

async function getCaseSummary(caseId: string): Promise<ResponseBody<CaseSummary>> {
  return get<CaseSummary>(`/cases/${caseId}/summary`);
}

async function getCaseAssignments(caseId: string): Promise<ResponseBody<CaseAssignment[]>> {
  return get<CaseAssignment[]>(`/case-assignments/${caseId}`);
}

async function getCaseAssociations(caseId: string): Promise<ResponseBody<Consolidation[]>> {
  return get<Consolidation[]>(`/cases/${caseId}/associated`);
}

async function getCaseHistory(caseId: string): Promise<ResponseBody<CaseHistory[]>> {
  return get<CaseHistory[]>(`/cases/${caseId}/history`);
}

async function getCourts(): Promise<ResponseBody<CourtDivisionDetails[]>> {
  return get<CourtDivisionDetails[]>(`/courts`);
}

async function getMe(): Promise<ResponseBody<CamsSession>> {
  return get<CamsSession>(`/me`);
}

async function getOfficeAttorneys(officeCode: string) {
  return get<AttorneyUser[]>(`/offices/${officeCode}/attorneys`);
}

async function getOfficeAssignees(officeCode: string) {
  return get<Staff[]>(`/offices/${officeCode}/assignees`);
}

async function getOffices(): Promise<ResponseBody<UstpOfficeDetails[]>> {
  return get<UstpOfficeDetails[]>(`/offices`);
}

async function getOrders(): Promise<ResponseBody<Order[]>> {
  return get<Order[]>(`/orders`);
}

const trusteeSearchResults: TrusteeSearchResult[] = [
  {
    trusteeId: 'fake-search-trustee-1',
    name: 'Riley Searchable',
    address: {
      address1: '200 Court Plaza',
      city: 'New York',
      state: 'NY',
      zipCode: '10007',
      countryCode: 'US',
    },
    phone: { number: '212-555-0142' },
    email: 'riley.searchable@example.com',
    appointments: [],
    matchType: 'exact',
  },
];

async function searchTrustees(
  name: string,
  _courtId?: string,
): Promise<ResponseBody<TrusteeSearchResult[]>> {
  const term = name.toLowerCase();
  return { data: trusteeSearchResults.filter((t) => t.name.toLowerCase().includes(term)) };
}

async function getTrusteeMatchVerifications(_params?: {
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<ResponseBody<TrusteeMatchVerificationListItem[]>> {
  return get<TrusteeMatchVerificationListItem[]>(`/trustee-match-verification`);
}

async function getTrusteeAppointmentVerifications(_params?: {
  status?: string;
}): Promise<ResponseBody<TrusteeAppointmentVerificationListItem[]>> {
  return get<TrusteeAppointmentVerificationListItem[]>(`/trustee-appointment-verification`);
}

async function getTrusteeAppointmentVerificationDetail(
  id: string,
  _trusteeId: string,
): Promise<ResponseBody<TrusteeAppointmentVerificationDetail>> {
  return get<TrusteeAppointmentVerificationDetail>(`/trustee-appointment-verification/${id}`);
}

/**
 * The fake refresh resolves 'appointment-task-1' and reports every other task still uncovered, so
 * both outcomes can be exercised against the fake API.
 */
async function refreshTrusteeAppointmentVerification(
  id: string,
  _trusteeId: string,
): Promise<ResponseBody<TrusteeAppointmentRefreshResult>> {
  const task = trusteeAppointmentVerifications.find((t) => t.id === id);
  if (!task) throw new Error(`Trustee appointment task ${id} not found.`);
  const data: TrusteeAppointmentRefreshResult =
    id === 'appointment-task-1'
      ? {
          outcome: 'resolved',
          trusteeName: trusteeAppointmentVerificationDetailsById[id]?.trusteeName ?? 'Trustee',
          updatedCaseCount: task.caseCount,
          task: { ...task, status: 'approved' },
        }
      : {
          outcome: 'still-uncovered',
          courtId: task.courtId,
          courtName: task.courtName,
          divisionCode: task.divisionCode,
          courtDivisionName: task.courtDivisionName,
          chapter: task.chapter,
        };
  return { meta: { self: `/trustee-appointment-verification/${id}` }, data };
}

async function getTrusteeMatchVerificationDetail(
  id: string,
  _trusteeId?: string,
): Promise<ResponseBody<EnrichedTrusteeMatchVerification>> {
  return get<EnrichedTrusteeMatchVerification>(`/trustee-match-verification/${id}`);
}

async function patchTrusteeVerificationOrderApproval(
  _id: string,
  _resolvedTrusteeId: string,
): Promise<void> {
  return;
}

/** Fakes a manual-search score: appends a plausible, all-exact-match candidate for the picked
 * trustee onto the stored detail's findings, same shape the real endpoint returns. Good enough
 * for local fake-API use - not used by any automated test, which mocks Api2 directly instead.
 * A picked trustee came from searchTrustees (trusteeSearchResults), whose ids are never real
 * trustees - the generic getTrustee()/get() mock ignores the id in its path and always returns
 * the same hardcoded trustee, so a search-result id is read straight from trusteeSearchResults
 * instead, splitting its one name string the same way DXTR/ACMS cityStateZipCountry-style data
 * would need to be split in the real projection. */
async function patchTrusteeMatchManualCandidate(
  id: string,
  trusteeId: string,
): Promise<ResponseBody<EnrichedTrusteeMatchVerification>> {
  const detail = trusteeMatchVerificationDetailsById[id] ?? trusteeMatchVerificationDetail;
  const searched = trusteeSearchResults.find((t) => t.trusteeId === trusteeId);
  let camsRaw: EnrichedTrusteeMatchVerification['findings']['candidates'][number]['camsRaw'];
  if (searched) {
    const [firstName, ...rest] = searched.name.split(' ');
    camsRaw = {
      trusteeId,
      firstName,
      lastName: rest.join(' '),
      name: searched.name,
      address: searched.address,
      phone: searched.phone,
      email: searched.email,
    };
  } else {
    const trustee = (await getTrustee(trusteeId)).data;
    camsRaw = {
      trusteeId,
      firstName: trustee.firstName,
      middleName: trustee.middleName,
      lastName: trustee.lastName,
      name: trustee.name,
      address: trustee.public?.address,
      phone: trustee.public?.phone,
      email: trustee.public?.email,
    };
  }
  const candidate = {
    camsRaw,
    camsNormalized: {},
    memo: {},
    scores: {
      doesNameMatch: { pass: true, quality: 'exact' as const },
      doesPhoneMatch: { pass: true, quality: 'exact' as const },
      doesAddressMatch: { pass: true, quality: 'exact' as const, points: 6, streetCloseness: 1 },
      doesCityMatch: { pass: true },
      doesStateMatch: { pass: true },
      doesZipCodeMatch: { pass: true },
      doesEmailMatch: { pass: true },
    },
    origin: 'manual-search',
  };
  const data: EnrichedTrusteeMatchVerification = {
    ...detail,
    findings: {
      ...detail.findings,
      candidates: [
        ...detail.findings.candidates.filter((c) => c.camsRaw.trusteeId !== trusteeId),
        candidate,
      ],
    },
  };
  return { meta: { self: `/trustee-match-verification/${id}` }, data };
}

async function getOrderSuggestions(caseId: string): Promise<ResponseBody<CaseSummary[]>> {
  return get<CaseSummary[]>(`/orders-suggestions/${caseId}/`);
}

async function patchTransferOrderApproval(_data: FlexibleTransferOrderAction): Promise<void> {
  return;
}

async function patchTransferOrderRejection(_data: FlexibleTransferOrderAction): Promise<void> {
  return;
}

async function getCaseNotes(caseId: string): Promise<ResponseBody<CaseNote[]>> {
  return get<CaseNote[]>(`/cases/${caseId}/notes`);
}

async function deleteCaseNote(_note: Partial<CaseNote>) {
  return;
}

async function getTrusteeCases(
  _trusteeId: string,
  _predicate?: { limit?: number; offset?: number },
): Promise<ResponseBody<TrusteeCaseListItem[]>> {
  return {
    data: [],
    pagination: { count: 0, totalCount: 0, currentPage: 1, totalPages: 0, limit: 25 },
  };
}

async function getTrusteeCaseDivisions(_trusteeId: string): Promise<ResponseBody<string[]>> {
  return { data: [] };
}

async function getTrusteeNotes(trusteeId: string): Promise<ResponseBody<TrusteeNote[]>> {
  return get<TrusteeNote[]>(`/trustees/${trusteeId}/notes`);
}

async function postTrusteeNote(_note: TrusteeNoteInput): Promise<void> {
  return;
}

async function putTrusteeNote(_note: TrusteeNoteInput): Promise<string | undefined> {
  return undefined;
}

async function deleteTrusteeNote(_note: Partial<TrusteeNote>) {
  return;
}

async function postCaseNote(note: CaseNoteInput): Promise<void> {
  await post(`/cases/${note.caseId}/notes`, { note }, {});
}

async function putCaseNote(_note: CaseNoteInput): Promise<string | undefined> {
  return randomId();
}

async function putConsolidationOrderApproval(
  data: ConsolidationOrderActionApproval,
): Promise<ResponseBody<ConsolidationOrder[]>> {
  return put<ConsolidationOrder[]>('/consolidations/approve', data);
}

async function putConsolidationOrderRejection(
  data: ConsolidationOrderActionRejection,
): Promise<ResponseBody<ConsolidationOrder[]>> {
  return put<ConsolidationOrder[]>('/consolidations/reject', data);
}

async function searchCases(
  predicate: CasesSearchPredicate,
  options: { includeAssignments?: boolean } = {},
): Promise<ResponseBody<SyncedCase[]>> {
  return post<SyncedCase[]>('/cases', predicate, options);
}

async function postStaffAssignments(action: StaffAssignmentAction): Promise<ResponseBody> {
  return post('/case-assignments', action, {});
}

async function getRoleAndOfficeGroupNames() {
  return get<RoleAndOfficeGroupNames>('/dev-tools/privileged-identity/groups');
}

async function getPrivilegedIdentityUsers() {
  return get<CamsUserReference[]>('/dev-tools/privileged-identity');
}

/** Every distinct region in the mocked office data: region 03 on DXTR, every other region on ACMS. */
function mockedCaseAppointmentSources(): RegionCaseAppointmentSource[] {
  const regionNamesById = new Map<string, string>();
  for (const office of MOCKED_USTP_OFFICES_ARRAY) {
    const regionId = office.regionId.padStart(2, '0');
    if (!regionNamesById.has(regionId)) {
      regionNamesById.set(regionId, office.regionName);
    }
  }
  return [...regionNamesById.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([regionId, regionName]) => ({
      regionId,
      regionName,
      // One DXTR region so the fake API shows both source states on the admin page.
      source: regionId === '03' ? ('DXTR' as const) : ('ACMS' as const),
    }));
}

async function getCaseAppointmentSources() {
  return get<RegionCaseAppointmentSource[]>('/dev-tools/case-appointment-source');
}

/** Echoes the switched region back as DXTR, unlike the generic patch(), which only echoes the body. */
async function patchCaseAppointmentSource(regionId: string) {
  const region = mockedCaseAppointmentSources().find((r) => r.regionId === regionId);
  const data: RegionCaseAppointmentSource = {
    regionId,
    regionName: region?.regionName ?? regionId,
    source: 'DXTR',
  };
  return { data };
}

async function getPrivilegedIdentityUser(userId: string) {
  return get<PrivilegedIdentityUser>(`/dev-tools/privileged-identity/${userId}`);
}

async function putPrivilegedIdentityUser(userId: string, action: ElevatePrivilegedUserAction) {
  await put(`/dev-tools/privileged-identity/${userId}`, action);
}

async function deletePrivilegedIdentityUser(userId: string) {
  await _delete(`/dev-tools/privileged-identity/${userId}`);
}

async function postTrustee(trustee: TrusteePatchBody) {
  return post('/trustees', trustee, {}) as unknown as Promise<ResponseBody<Trustee>>;
}

async function patchTrustee(id: string, trustee: TrusteePatchBody) {
  return patch(`/trustees/${id}`, trustee, {}) as unknown as Promise<ResponseBody<Trustee>>;
}

async function getTrustees(_status?: string) {
  return get<TrusteeListItem[]>('/trustees');
}

async function getTrustee(id: string) {
  return get<Trustee>(`/trustees/${id}`);
}

async function getTrusteeHistory(_ignore: string): Promise<ResponseBody<TrusteeHistory[]>> {
  return {
    data: [
      {
        id: '527cb44d-0e79-453c-a75e-85617ccdc89b',
        trusteeId: '7d4e2a0b-c39a-4f57-b2c6-ea1fc3c61488',
        documentType: 'AUDIT_NAME',
        updatedOn: '2023-12-14T21:39:18.909Z',
        updatedBy: {
          id: 'SYSTEM',
          name: 'SYSTEM',
        },
        before: 'John Doe',
        after: 'John M. Doe',
      } as TrusteeHistory,
      {
        id: '26de2413-7050-41f2-9882-38cab0e141e2',
        trusteeId: 'a8f72c5d-6e94-4b1a-9d3e-8c7b59a23f01',
        documentType: 'AUDIT_PUBLIC_CONTACT',
        updatedOn: '2023-12-15T14:22:45.123Z',
        updatedBy: {
          id: 'SYSTEM',
          name: 'SYSTEM',
        },
        before: {
          email: 'john.doe@example.com',
          phone: {
            number: '555-123-4567',
            extension: '101',
          },
          address: {
            address1: '123 Main St',
            city: 'Anytown',
            state: 'NY',
            zipCode: '10001',
            countryCode: 'US',
          },
        },
        after: {
          email: 'john.m.doe@example.com',
          phone: {
            number: '555-123-4567',
            extension: '101',
          },
          address: {
            address1: '456 Oak Ave',
            city: 'Newtown',
            state: 'NY',
            zipCode: '10002',
            countryCode: 'US',
          },
        },
      } as TrusteeHistory,
      {
        id: 'c0045b96-3f64-4e5e-b9aa-78f7a98d921a',
        trusteeId: 'c6b3e9a2-7d51-48f9-b0e4-3a5c2d1f8e7a',
        documentType: 'AUDIT_INTERNAL_CONTACT',
        updatedOn: '2023-12-16T09:15:30.456Z',
        updatedBy: {
          id: 'guid-15929',
          name: 'Ben Brown',
        },
        before: {
          email: 'internal.doe@example.org',
          phone: {
            number: '555-987-6543',
            extension: '202',
          },
          address: {
            address1: '789 Elm St',
            address2: 'Suite 100',
            city: 'Oldcity',
            state: 'NY',
            zipCode: '10003',
            countryCode: 'US',
          },
        },
        after: {
          email: 'internal.m.doe@example.org',
          phone: {
            number: '555-987-6543',
            extension: '303',
          },
          address: {
            address1: '789 Elm St',
            address2: 'Suite 200',
            city: 'Oldcity',
            state: 'NY',
            zipCode: '10003',
            countryCode: 'US',
          },
        },
      } as TrusteeHistory,
    ],
  };
}

// Mirrors the trustee-key-dates seed scenario: a populated Ch12 Case by Case
// appointment and an empty Ch13 one, so the accordion variants can be exercised
// against the fake API without standing up the database.
const MOCK_CH12_CASE_BY_CASE_APPOINTMENT_ID = 'appointment-ch12-cbc';
const MOCK_CH13_CASE_BY_CASE_APPOINTMENT_ID = 'appointment-ch13-cbc';

async function getTrusteeAppointments(trusteeId: string) {
  return {
    data: [
      {
        id: 'appointment-1',
        trusteeId,
        chapter: '7' as const,
        appointmentType: 'panel' as const,
        courtId: '0208',
        divisionCode: '081',
        appointedDate: '2023-01-01T00:00:00Z',
        status: 'active' as const,
        effectiveDate: '2023-01-01T00:00:00Z',
        updatedOn: '2023-01-01T00:00:00Z',
        updatedBy: { id: 'user-1', name: 'Mock User' },
      },
      {
        id: MOCK_CH12_CASE_BY_CASE_APPOINTMENT_ID,
        trusteeId,
        chapter: '12' as const,
        appointmentType: 'case-by-case' as const,
        courtId: '0208',
        courtName: 'Southern District of New York',
        courtDivisionName: 'Manhattan',
        divisionCode: '081',
        appointedDate: '2023-02-01T00:00:00Z',
        status: 'active' as const,
        effectiveDate: '2023-02-01T00:00:00Z',
        updatedOn: '2023-02-01T00:00:00Z',
        updatedBy: { id: 'user-1', name: 'Mock User' },
      },
      {
        id: MOCK_CH13_CASE_BY_CASE_APPOINTMENT_ID,
        trusteeId,
        chapter: '13' as const,
        appointmentType: 'case-by-case' as const,
        courtId: '0208',
        courtName: 'Southern District of New York',
        courtDivisionName: 'Brooklyn',
        divisionCode: '091',
        appointedDate: '2022-05-01T00:00:00Z',
        status: 'inactive' as const,
        effectiveDate: '2024-01-01T00:00:00Z',
        updatedOn: '2024-01-01T00:00:00Z',
        updatedBy: { id: 'user-1', name: 'Mock User' },
      },
    ],
  };
}

async function postTrusteeAppointment(trusteeId: string, appointment: TrusteeAppointmentInput) {
  return post(`/trustees/${trusteeId}/appointments`, appointment, {});
}

async function putTrusteeAppointment(
  trusteeId: string,
  appointmentId: string,
  appointment: TrusteeAppointmentInput,
) {
  return put(`/trustees/${trusteeId}/appointments/${appointmentId}`, appointment, {});
}

async function getTrusteeStaff(_trusteeId: string) {
  return {
    data: [] as TrusteeStaff[],
  };
}

async function getStaffMember(trusteeId: string, staffId: string) {
  return {
    data: {
      id: staffId,
      trusteeId,
      name: 'Jane Doe',
      title: 'Paralegal',
      contact: {
        address: {
          address1: '123 Main St',
          city: 'Springfield',
          state: 'IL',
          zipCode: '62701',
          countryCode: 'US',
        },
        phone: { number: '555-123-4567' },
        email: 'jane.doe@example.com',
      },
      updatedBy: { id: 'user-1', name: 'Admin User' },
      updatedOn: new Date().toISOString(),
    } as TrusteeStaff,
  };
}

async function createStaffMember(trusteeId: string, staffMember: TrusteeStaffInput) {
  return {
    data: {
      id: randomId(),
      trusteeId,
      ...staffMember,
      updatedBy: { id: 'user-1', name: 'Admin User' },
      updatedOn: new Date().toISOString(),
    } as TrusteeStaff,
  };
}

async function updateStaffMember(
  trusteeId: string,
  staffId: string,
  staffMember: TrusteeStaffInput,
) {
  return {
    data: {
      id: staffId,
      trusteeId,
      ...staffMember,
      updatedBy: { id: 'user-1', name: 'Admin User' },
      updatedOn: new Date().toISOString(),
    } as TrusteeStaff,
  };
}

async function deleteStaffMember(_trusteeId: string, _staffId: string) {
  return;
}

async function getSoftwareList() {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: [
      {
        id: '1',
        documentType: 'BANKRUPTCY_SOFTWARE' as const,
        name: 'Axos',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
      {
        id: '2',
        documentType: 'BANKRUPTCY_SOFTWARE' as const,
        name: 'BlueStylus',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
      {
        id: '3',
        documentType: 'BANKRUPTCY_SOFTWARE' as const,
        name: 'Epiq',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
    ],
  };
}

async function createSoftware(data: { name: string }) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: crypto.randomUUID(),
      documentType: 'BANKRUPTCY_SOFTWARE' as const,
      name: data.name,
      status: 'active' as const,
      updatedOn: now,
      updatedBy: mockUser,
    },
  };
}

async function getSoftware(softwareId: string) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: softwareId,
      documentType: 'BANKRUPTCY_SOFTWARE' as const,
      name: 'Mock Software',
      status: 'active' as const,
      updatedOn: now,
      updatedBy: mockUser,
    },
  };
}

async function getSoftwareName(_softwareId: string) {
  return {
    data: { name: 'Mock Software' },
  };
}

async function updateSoftware(
  softwareId: string,
  data: Partial<Pick<BankruptcySoftwareProfile, 'name' | 'status' | 'contact'>>,
) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: softwareId,
      documentType: 'BANKRUPTCY_SOFTWARE' as const,
      name: data.name ?? 'Mock Software',
      status: data.status ?? ('active' as const),
      contact: data.contact,
      updatedOn: now,
      updatedBy: mockUser,
    },
  };
}

async function addAssociatedBank(softwareId: string, bankId: string, bankName: string) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: softwareId,
      documentType: 'BANKRUPTCY_SOFTWARE' as const,
      name: 'Mock Software',
      status: 'active' as const,
      associatedBanks: [{ bankId, bankName, status: 'active' as const }],
      updatedOn: now,
      updatedBy: mockUser,
    },
  };
}

async function updateBankAssociationStatus(
  softwareId: string,
  bankId: string,
  status: 'active' | 'inactive',
) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: softwareId,
      documentType: 'BANKRUPTCY_SOFTWARE' as const,
      name: 'Mock Software',
      status: 'active' as const,
      associatedBanks: [{ bankId, bankName: 'Mock Bank', status }],
      updatedOn: now,
      updatedBy: mockUser,
    },
  };
}

async function getBanks() {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: [
      {
        id: '1',
        documentType: 'BANK_PROFILE' as const,
        name: 'Bank of America',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
      {
        id: '2',
        documentType: 'BANK_PROFILE' as const,
        name: 'Chase Bank',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
      {
        id: '3',
        documentType: 'BANK_PROFILE' as const,
        name: 'Wells Fargo',
        status: 'active' as const,
        updatedOn: now,
        updatedBy: mockUser,
      },
    ] as BankProfile[],
  };
}

async function createBank(data: Pick<BankProfile, 'name'>) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: crypto.randomUUID(),
      documentType: 'BANK_PROFILE' as const,
      name: data.name,
      status: 'active' as const,
      updatedOn: now,
      updatedBy: mockUser,
    } as BankProfile,
  };
}

async function getBank(bankId: string) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: bankId,
      documentType: 'BANK_PROFILE' as const,
      name: 'Mock Bank',
      status: 'active' as const,
      updatedOn: now,
      updatedBy: mockUser,
    } as BankProfile,
  };
}

async function updateBank(bankId: string, data: Pick<BankProfile, 'name' | 'status'>) {
  const mockUser = { id: 'system', name: 'System' };
  const now = new Date().toISOString();
  return {
    data: {
      id: bankId,
      documentType: 'BANK_PROFILE' as const,
      name: data.name,
      status: data.status,
      updatedOn: now,
      updatedBy: mockUser,
    } as BankProfile,
  };
}

async function getBankHistory(_bankId: string) {
  return { data: [] };
}

// Deterministic fake-API CAMS users (MockData would pull faker into the app bundle). 45 users give
// three pages of 20.
const MOCK_CAMS_USER_FIRST_NAMES = [
  'Alex',
  'Blair',
  'Casey',
  'Devon',
  'Emery',
  'Finley',
  'Gray',
  'Harper',
  'Indy',
];
const MOCK_CAMS_USER_LAST_NAMES = ['Adams', 'Baker', 'Chen', 'Diaz', 'Evans'];
const MOCK_CAMS_USERS: CamsUserWithPermissions[] = MOCK_CAMS_USER_LAST_NAMES.flatMap((last) =>
  MOCK_CAMS_USER_FIRST_NAMES.map((first) => ({
    id: `mock-cams-user-${first}-${last}`.toLowerCase(),
    name: `${first} ${last}`,
    email: `${first}.${last}@example.com`.toLowerCase(),
    permissions: [],
  })),
).sort((a, b) => a.name.localeCompare(b.name));

const SEEDED_PERMISSION_DATE = '2026-11-01T00:00:00.000Z';

function mockPermission(
  userId: string,
  role: CamsRoleType,
  regionId: string | null,
  officeCode: string | null,
  assignedAt = SEEDED_PERMISSION_DATE,
): UserRoleAssignment {
  const user = MOCK_CAMS_USERS.find((u) => u.id === userId);
  return {
    documentType: 'USER_ROLE_ASSIGNMENT',
    id: `mock-permission-${userId}-${role}-${regionId ?? 'all'}-${officeCode ?? 'all'}`,
    userId,
    userName: user?.name ?? '',
    email: user?.email,
    role,
    regionId,
    officeCode,
    assignedBy: 'mock-super-user',
    assignedByName: 'Mock Super User',
    assignedAt,
    active: true,
    activeKey: activeKeyFor(role, regionId, officeCode),
  };
}

// A few fake-API users hold permissions of every scope, so the table, the overlap rule and the
// screen-reader sentences have something to show.
const MANHATTAN_CODE = 'USTP_CAMS_Region_2_Office_Manhattan';
const BUFFALO_CODE = 'USTP_CAMS_Region_2_Office_Buffalo';
const SEEDED_PERMISSIONS: [string, CamsRoleType, string | null, string | null][] = [
  ['mock-cams-user-alex-adams', CamsRole.TrialAttorney, '2', MANHATTAN_CODE],
  ['mock-cams-user-blair-adams', CamsRole.TrialAttorney, '2', MANHATTAN_CODE],
  ['mock-cams-user-blair-adams', CamsRole.Auditor, '2', BUFFALO_CODE],
  ['mock-cams-user-casey-adams', CamsRole.TrialAttorney, '2', null],
  ['mock-cams-user-devon-adams', CamsRole.Paralegal, null, null],
  ['mock-cams-user-emery-adams', CamsRole.SuperUser, null, null],
];
for (const [userId, role, regionId, officeCode] of SEEDED_PERMISSIONS) {
  MOCK_CAMS_USERS.find((u) => u.id === userId)?.permissions.push(
    mockPermission(userId, role, regionId, officeCode),
  );
}

// Dedicated a11y-test trigger, as for grants: the name filter 'fail' makes CAMS Users and Change
// History fail to load, so their load-error alerts show without going offline (which also blocks
// the alert's icon).
// An exact match on purpose, unlike the name filter: a real search such as 'Fail' still searches.
const LOAD_FAILURE_NAME = 'fail';

// The backend's matching (the shared includesIgnoringCase and matchesScopeFilter), combined with AND.
async function getCamsUsers(predicate: CamsUsersPredicate) {
  if (predicate.name === LOAD_FAILURE_NAME) throw new Error('Unable to load CAMS users.');
  const { scopes, roles } = predicate;
  const listed =
    scopes?.length || roles?.length
      ? MOCK_CAMS_USERS.map((user) => ({
          ...user,
          permissions: user.permissions.filter(
            (permission) =>
              (!scopes?.length || scopes.some((scope) => matchesScopeFilter(permission, scope))) &&
              (!roles?.length || roles.includes(permission.role)),
          ),
        })).filter((user) => user.permissions.length > 0)
      : MOCK_CAMS_USERS;
  const matching = listed.filter(
    (user) =>
      includesIgnoringCase(user.name, predicate.name) &&
      includesIgnoringCase(user.email, predicate.email),
  );
  const data = matching.slice(predicate.offset, predicate.offset + predicate.limit);
  return {
    data,
    pagination: {
      count: data.length,
      totalCount: matching.length,
      currentPage: Math.floor(predicate.offset / predicate.limit) + 1,
      totalPages: Math.ceil(matching.length / predicate.limit),
      limit: predicate.limit,
    },
  };
}

// Change History rows for the fake API, newest first: one of each kind the table shows (granted,
// replaced, removed, Super User). Static: grants and removals made through the fake API are not
// added.
function mockChange(
  userId: string,
  performedAt: string,
  kind: PermissionChange['kind'],
  previous: PermissionChange['previous'],
  next: PermissionChange['next'],
): PermissionChange {
  const user = MOCK_CAMS_USERS.find((u) => u.id === userId);
  // The permission the row is about: the granted one, or the one replaced or removed.
  const permission = (kind === 'granted' ? next : previous)!;
  const assignmentId = `mock-permission-${userId}-${permission.role}-${permission.regionId ?? 'all'}-${permission.officeCode ?? 'all'}`;
  return {
    auditId: `mock-audit-${assignmentId}-${kind}-${performedAt}`,
    assignmentId,
    userId,
    userName: user?.name ?? '',
    performedBy: 'mock-super-user',
    performedByName: 'Mock Super User',
    performedAt,
    kind,
    previous,
    next,
  };
}

const MANHATTAN_ATTORNEY = {
  role: CamsRole.TrialAttorney,
  regionId: '2',
  officeCode: MANHATTAN_CODE,
};
const REGION_2_ATTORNEY = { role: CamsRole.TrialAttorney, regionId: '2', officeCode: null };
const BUFFALO_AUDITOR = { role: CamsRole.Auditor, regionId: '2', officeCode: BUFFALO_CODE };
const WILMINGTON_PARALEGAL = {
  role: CamsRole.Paralegal,
  regionId: '3',
  officeCode: 'USTP_CAMS_Region_3_Office_Wilmington',
};
const NATIONAL_PARALEGAL = { role: CamsRole.Paralegal, regionId: null, officeCode: null };
const MOCK_PERMISSION_CHANGES: PermissionChange[] = [
  mockChange(
    'mock-cams-user-finley-adams',
    '2026-11-25T15:00:00.000Z',
    'removed',
    BUFFALO_AUDITOR,
    null,
  ),
  mockChange(
    'mock-cams-user-casey-adams',
    '2026-11-20T15:00:00.000Z',
    'replaced',
    MANHATTAN_ATTORNEY,
    REGION_2_ATTORNEY,
  ),
  mockChange(
    'mock-cams-user-casey-adams',
    '2026-11-20T15:00:00.000Z',
    'granted',
    null,
    REGION_2_ATTORNEY,
  ),
  // A replacement whose Previous and New are in different scopes: Region 3 and every region.
  mockChange(
    'mock-cams-user-devon-adams',
    '2026-11-15T15:00:00.000Z',
    'replaced',
    WILMINGTON_PARALEGAL,
    NATIONAL_PARALEGAL,
  ),
  mockChange(
    'mock-cams-user-devon-adams',
    '2026-11-15T15:00:00.000Z',
    'granted',
    null,
    NATIONAL_PARALEGAL,
  ),
  mockChange(
    'mock-cams-user-devon-adams',
    '2026-11-10T15:00:00.000Z',
    'granted',
    null,
    WILMINGTON_PARALEGAL,
  ),
  mockChange(
    'mock-cams-user-gray-adams',
    '2026-11-04T15:00:00.000Z',
    'granted',
    null,
    MANHATTAN_ATTORNEY,
  ),
  mockChange(
    'mock-cams-user-finley-adams',
    '2026-11-03T15:00:00.000Z',
    'granted',
    null,
    BUFFALO_AUDITOR,
  ),
  mockChange(
    'mock-cams-user-casey-adams',
    '2026-11-02T15:00:00.000Z',
    'granted',
    null,
    MANHATTAN_ATTORNEY,
  ),
  // Casey Adams's Region 2 and Devon Adams's national permissions come from the replacements above,
  // not seeded grants.
  ...SEEDED_PERMISSIONS.filter(
    ([userId]) => !['mock-cams-user-casey-adams', 'mock-cams-user-devon-adams'].includes(userId),
  ).map(([userId, role, regionId, officeCode]) =>
    mockChange(userId, SEEDED_PERMISSION_DATE, 'granted', null, { role, regionId, officeCode }),
  ),
];

// The server matches the affected user's current name; the fake API's names never change, so the
// name saved on each row stands in for it. Scopes use the server's rule on either side of a change.
async function getPermissionChanges(predicate: PermissionChangesPredicate) {
  if (predicate.name === LOAD_FAILURE_NAME) throw new Error('Unable to load permission changes.');
  const inScopes = (change: PermissionChange) =>
    !predicate.scopes?.length ||
    [change.previous, change.next].some(
      (side) => side !== null && predicate.scopes!.some((scope) => matchesScopeFilter(side, scope)),
    );
  const matching = MOCK_PERMISSION_CHANGES.filter(
    (change) => includesIgnoringCase(change.userName, predicate.name) && inScopes(change),
  );
  const data = matching.slice(predicate.offset, predicate.offset + predicate.limit);
  return {
    data,
    pagination: {
      count: data.length,
      totalCount: matching.length,
      currentPage: Math.floor(predicate.offset / predicate.limit) + 1,
      totalPages: Math.ceil(matching.length / predicate.limit),
      limit: predicate.limit,
    },
  };
}

// A simplified copy of the server rules (scope checks, idempotent repeats, the overlap rule) for the
// fake API only. The server, UserAccessUseCase.grantPermission, is the source of truth.
async function grantPermission(request: RoleAssignmentGrantRequest) {
  // Dedicated a11y-test trigger: repeating Alex Adams's own seeded Trial Attorney/Manhattan grant
  // (always the CAMS Users table's first row) always fails, so the accessibility suite can reach
  // the modal's save-failed state. Narrow and specific on purpose: any other grant to Alex Adams,
  // including a first-time one while manually exercising the fake API, behaves normally.
  if (
    request.userId === 'mock-cams-user-alex-adams' &&
    request.role === CamsRole.TrialAttorney &&
    request.regionId === '2' &&
    request.officeCode === MANHATTAN_CODE
  ) {
    throw new Error('Unable to create role assignment.');
  }
  const user = MOCK_CAMS_USERS.find((u) => u.id === request.userId);
  if (!user) throw new Error('The user is not a CAMS user.');
  const scope = mockScope(request);
  const activeKey = activeKeyFor(request.role, scope.regionId, scope.officeCode);
  const sameRole = user.permissions.filter((p) => p.active && p.role === request.role);
  const permission =
    sameRole.find((p) => p.activeKey === activeKey) ??
    mockPermission(
      user.id,
      request.role,
      scope.regionId,
      scope.officeCode,
      new Date().toISOString(),
    );
  const replaced = sameRole
    .filter((p) => p.activeKey !== activeKey && scopesOverlap(p, scope))
    .map((p) => ({ ...p, active: false, activeKey: inactiveKeyFor(p.id) }));
  const replacedIds = new Set(replaced.map((p) => p.id));
  user.permissions = [
    ...user.permissions.filter((p) => !replacedIds.has(p.id) && p.id !== permission.id),
    permission,
  ];
  return { data: { permission, replaced } };
}

// Like the server's UserAccessUseCase.removePermission: a permission the user doesn't hold is a
// no-op. The fake API drops it from the list; the server keeps it, inactive.
async function removePermission(request: PermissionRemovalRequest) {
  const user = MOCK_CAMS_USERS.find((u) => u.id === request.userId);
  if (!user) return;
  user.permissions = user.permissions.filter((p) => p.id !== request.permissionId);
}

function mockScope(request: RoleAssignmentGrantRequest): PermissionScope {
  const everyRegion = request.regionId === ALL_SCOPE;
  const everyOffice = request.officeCode === ALL_SCOPE;
  if (request.role === CamsRole.SuperUser || everyRegion) {
    if (!everyRegion || !everyOffice) throw new Error('Invalid scope for this role.');
    return { regionId: null, officeCode: null };
  }
  if (isPartialNoRegion(request))
    throw new Error('No Region must be none for both region and office.');
  if (isNoRegion(request)) return { regionId: NO_REGION, officeCode: NO_REGION };
  if (everyOffice) {
    if (!MOCKED_USTP_OFFICES_ARRAY.some((o) => o.regionId === request.regionId)) {
      throw new Error('The region does not exist.');
    }
    return { regionId: request.regionId, officeCode: null };
  }
  const office = MOCKED_USTP_OFFICES_ARRAY.find((o) => o.officeCode === request.officeCode);
  if (office?.regionId !== request.regionId) {
    throw new Error('The office is not in that region.');
  }
  return { regionId: office.regionId, officeCode: office.officeCode };
}

async function getBankTrustees(_bankId: string, _limit?: number, _offset?: number) {
  return {
    data: [],
    pagination: { count: 0, totalCount: 0, currentPage: 1, totalPages: 1, limit: 25 },
  };
}

async function getSoftwareHistory(_softwareId: string) {
  return { data: [] };
}

async function getSoftwareTrusteeCounts(_softwareId: string) {
  return { data: {} };
}

async function getSoftwareTrustees(_softwareId: string, _limit?: number, _offset?: number) {
  return {
    data: [],
    pagination: { count: 0, totalCount: 0, currentPage: 1, totalPages: 0, limit: 25 },
  };
}

async function getSoftwareBankTrustees(
  _softwareId: string,
  _bankId: string,
  _limit?: number,
  _offset?: number,
) {
  return {
    data: [],
    pagination: { count: 0, totalCount: 0, currentPage: 1, totalPages: 0, limit: 25 },
  };
}

async function postCaseReload(_caseId: string) {
  return;
}

// Fake API: a stateful trustee data report. It starts with one completed run. A POST queues a
// run; the next GET reports it running and the one after that completes it.
const MOCK_TRUSTEE_DATA_REPORT_SUMMARY: TrusteeDataReportSummary = {
  trusteesCompared: 1184,
  todOnly: 6,
  todOnlyStatusMissing: 1,
  // More than one drill-in page (25 rows), so paging can be tried locally.
  camsOnly: 30,
  fieldDifferences: 14,
  fieldDifferencesByField: {
    name: 2,
    companyName: 1,
    publicAddress: 5,
    internalAddress: 1,
    phone: 4,
    email: 1,
  },
  appointmentsTodOnly: 8,
  appointmentsCamsOnly: 5,
  appointmentFieldDifferences: 12,
  appointmentFieldDifferencesByField: { status: 7, appointedDate: 2, effectiveDate: 3 },
  appointmentsDivisionsNarrowed: 9,
  todAppointmentsNotTranslated: 4,
  todRecordsDisagree: 3,
  changedOrCreatedInCams: 13,
  differedSinceLoad: 47,
  emailOutcomes: {
    sent: 5,
    failed: 1,
    'no-record': 2,
    'before-emails': 1,
    'older-than-records': 1,
    'no-email-for-new-trustees': 2,
    'no-email-for-internal-contact-changes': 1,
  },
};

let mockTrusteeDataReport: TrusteeDataReportStatus = {
  latestCompletedRun: {
    runId: 'mock-trustee-data-report-1',
    status: 'completed',
    startedBy: { id: 'mock-superuser', name: 'Mock SuperUser' },
    queuedAt: '2026-11-16T14:00:00.000Z',
    startedAt: '2026-11-16T14:00:05.000Z',
    finishedAt: '2026-11-16T14:03:40.000Z',
    summary: MOCK_TRUSTEE_DATA_REPORT_SUMMARY,
    emailRecords: { available: true, from: '2026-09-07T00:00:00.000Z' },
  },
};

async function getTrusteeDataReport(): Promise<ResponseBody<TrusteeDataReportStatus>> {
  const active = mockTrusteeDataReport.activeRun;
  if (active?.status === 'queued') {
    mockTrusteeDataReport = {
      ...mockTrusteeDataReport,
      activeRun: { ...active, status: 'running', startedAt: new Date().toISOString() },
    };
  } else if (active?.status === 'running') {
    mockTrusteeDataReport = {
      latestCompletedRun: {
        ...active,
        status: 'completed',
        finishedAt: new Date().toISOString(),
        summary: MOCK_TRUSTEE_DATA_REPORT_SUMMARY,
        emailRecords: { available: true, from: '2026-09-07T00:00:00.000Z' },
      },
    };
  }
  return { data: structuredClone(mockTrusteeDataReport) };
}

function mockDifferencesCount(
  summary: TrusteeDataReportSummary,
  { kind, field, statusMissing }: TrusteeDataDifferenceCategory,
): number {
  switch (kind) {
    case 'tod-only':
      return statusMissing ? summary.todOnlyStatusMissing : summary.todOnly;
    case 'cams-only':
      return summary.camsOnly;
    case 'field':
      return field
        ? summary.fieldDifferencesByField[field as keyof typeof summary.fieldDifferencesByField]
        : summary.fieldDifferences;
    case 'appointment-tod-only':
      return summary.appointmentsTodOnly;
    case 'appointment-cams-only':
      return summary.appointmentsCamsOnly;
    case 'appointment-field':
      return field
        ? summary.appointmentFieldDifferencesByField[
            field as keyof typeof summary.appointmentFieldDifferencesByField
          ]
        : summary.appointmentFieldDifferences;
    case 'appointment-divisions-narrowed':
      return summary.appointmentsDivisionsNarrowed;
    case 'tod-appointment-not-translated':
      return summary.todAppointmentsNotTranslated;
    case 'tod-records-disagree':
      return summary.todRecordsDisagree;
  }
}

/** A made-up cause: every third row was changed in CAMS, every fifth of those created. */
function mockCause(n: number): TrusteeDataCause {
  if (n % 3 !== 0) return { type: 'since-load' };
  return {
    type: n % 5 === 0 ? 'created-in-cams' : 'changed-in-cams',
    updatedBy: 'Mock Admin',
    updatedOn: '2026-10-14T15:00:00.000Z',
  };
}

/** A made-up email outcome for a row a CAMS user caused, cycling through the outcomes. */
function withMockEmailOutcome(row: TrusteeDataDifference, n: number): TrusteeDataDifference {
  if (row.cause?.type !== 'changed-in-cams' && row.cause?.type !== 'created-in-cams') return row;
  if (row.kind === 'cams-only') return { ...row, emailOutcome: 'no-email-for-new-trustees' };
  if (row.field === 'internalAddress') {
    return { ...row, emailOutcome: 'no-email-for-internal-contact-changes' };
  }
  return {
    ...row,
    emailOutcome: TRUSTEE_DATA_EMAIL_OUTCOMES[n % TRUSTEE_DATA_EMAIL_OUTCOMES.length],
  };
}

/** A made-up row of the category; index n gives each row its own trustee. */
function mockDifferenceRow(
  { kind, field, statusMissing }: TrusteeDataDifferenceCategory,
  n: number,
): TrusteeDataDifference {
  const number = String(n + 1).padStart(2, '0');
  const todId = String(1000 + n);
  const inCams = { camsTrusteeId: `mock-trustee-${number}`, trusteeName: `Mock Trustee ${number}` };
  const appointment = {
    courtId: '0208',
    courtName: 'Southern District of New York',
    chapter: '7' as const,
    appointmentType: 'panel' as const,
  };
  switch (kind) {
    case 'tod-only':
      return {
        kind,
        todIds: [todId],
        trusteeName: `TOD Trustee ${number}`,
        ...(statusMissing ? { todStatusMissing: true } : {}),
      };
    case 'cams-only':
      return { kind, ...inCams, todIds: [], cause: mockCause(n) };
    case 'field': {
      const rowField = field ?? TRUSTEE_PROFILE_FIELDS[n % TRUSTEE_PROFILE_FIELDS.length];
      const isAddress = rowField === 'publicAddress' || rowField === 'internalAddress';
      return {
        kind,
        ...inCams,
        todIds: [todId],
        field: rowField,
        camsValue: isAddress
          ? `${n + 100} West Liberty Street\nSuite ${number}\nCharles Town, WV 25414`
          : `CAMS value ${number}`,
        todValue: isAddress
          ? `${n + 100} West Liberty Street\nCharles Town, WV 25414`
          : `TOD value ${number}`,
        cause: mockCause(n),
      };
    }
    case 'appointment-field':
      return {
        kind,
        ...inCams,
        todIds: [todId],
        appointment,
        field: field ?? 'status',
        camsValue: 'active',
        todValue: 'resigned',
        cause: mockCause(n),
      };
    case 'appointment-divisions-narrowed':
      return {
        kind,
        ...inCams,
        todIds: [todId],
        appointment,
        camsValue: '081',
        todValue: '081, 084, 087',
        cause: mockCause(n),
      };
    case 'tod-appointment-not-translated':
      return {
        kind,
        ...inCams,
        todIds: [todId],
        todAppointment: { district: 'Nowhere', state: 'Atlantis', chapter: '13', status: 'S' },
        reason: 'Unmapped district: Nowhere, Atlantis',
      };
    case 'appointment-cams-only':
      return { kind, ...inCams, todIds: [todId], appointment, cause: mockCause(n) };
    case 'tod-records-disagree': {
      // A Chapter 7 record and a Subchapter V record with different office addresses.
      const otherTodId = String(2000 + n);
      return {
        kind,
        ...inCams,
        todIds: [todId, otherTodId],
        disagreeingFields: ['publicAddress', 'phone'],
        todRecords: [
          {
            todId,
            values: {
              publicAddress: `${n + 100} West Liberty Street\nCharles Town, WV 25414`,
              phone: '304-555-0100',
            },
          },
          {
            todId: otherTodId,
            values: {
              publicAddress: `${n + 200} Main Street\nMartinsburg, WV 25401`,
              phone: '304-555-0199',
            },
          },
        ],
      };
    }
    default:
      return { kind, ...inCams, todIds: [todId], appointment };
  }
}

async function getTrusteeDataReportDifferences(
  category: TrusteeDataDifferenceCategory,
  { offset, limit }: { offset: number; limit: number },
): Promise<ResponseBody<TrusteeDataReportRows>> {
  const run = mockTrusteeDataReport.latestCompletedRun;
  const totalCount = run?.summary
    ? mockDifferencesCount(MOCK_TRUSTEE_DATA_REPORT_SUMMARY, category)
    : 0;
  const rows = Array.from({ length: Math.max(0, Math.min(limit, totalCount - offset)) }, (_, i) =>
    withMockEmailOutcome(mockDifferenceRow(category, offset + i), offset + i),
  );
  return {
    data: { runId: run?.runId, finishedAt: run?.finishedAt, rows },
    pagination: {
      count: rows.length,
      totalCount,
      currentPage: Math.floor(offset / limit) + 1,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      limit,
    },
  };
}

async function postTrusteeDataReport(): Promise<ResponseBody<TrusteeDataReportRun>> {
  if (mockTrusteeDataReport.activeRun) {
    throw new CamsHttpError(409, 'A trustee data report is already running.');
  }
  const run: TrusteeDataReportRun = {
    runId: `mock-trustee-data-report-${Date.now()}`,
    status: 'queued',
    startedBy: { id: 'mock-superuser', name: 'Mock SuperUser' },
    queuedAt: new Date().toISOString(),
  };
  mockTrusteeDataReport = { ...mockTrusteeDataReport, activeRun: run };
  return { data: run };
}

async function getCaseTrusteeAppointment(
  _caseId: string,
): Promise<ResponseBody<CaseTrusteeAppointmentHistory>> {
  const data: CaseTrusteeAppointmentHistory = {
    current: {
      id: 'case-appt-003',
      caseId: _caseId,
      trusteeId: 'trustee-001',
      assignedOn: '2024-01-14T00:00:00.000Z',
      appointedDate: '2024-01-14',
      updatedOn: '2024-01-14T00:00:00.000Z',
      updatedBy: { id: 'user-1', name: 'Mock User' },
      createdOn: '2024-01-14T00:00:00.000Z',
      createdBy: { id: 'user-1', name: 'Mock User' },
    },
    history: [
      {
        id: 'case-appt-002',
        caseId: _caseId,
        trusteeId: 'trustee-002',
        trusteeName: 'William Harold',
        assignedOn: '2022-11-22T00:00:00.000Z',
        appointedDate: '2022-11-22',
        unassignedOn: '2024-01-14T00:00:00.000Z',
        updatedOn: '2024-01-14T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'Mock User' },
        createdOn: '2022-11-22T00:00:00.000Z',
        createdBy: { id: 'user-1', name: 'Mock User' },
      },
      {
        id: 'case-appt-001',
        caseId: _caseId,
        trusteeId: 'trustee-003',
        trusteeName: 'James Smith',
        assignedOn: '2020-03-13T00:00:00.000Z',
        appointedDate: '2020-03-13',
        unassignedOn: '2022-11-22T00:00:00.000Z',
        updatedOn: '2022-11-22T00:00:00.000Z',
        updatedBy: { id: 'user-1', name: 'Mock User' },
        createdOn: '2020-03-13T00:00:00.000Z',
        createdBy: { id: 'user-1', name: 'Mock User' },
      },
    ],
  };
  return { data };
}

async function getUpcomingKeyDates(
  trusteeId: string,
  appointmentId: string,
): Promise<ResponseBody<TrusteeUpcomingKeyDates | null>> {
  // Only the Ch12 Case by Case appointment is populated; the Ch13 one is left
  // empty so the "no date added" rendering stays reachable in the fake API.
  if (appointmentId !== MOCK_CH12_CASE_BY_CASE_APPOINTMENT_ID) {
    return { data: null };
  }
  return {
    data: {
      id: 'key-dates-ch12-cbc',
      documentType: 'TRUSTEE_UPCOMING_REPORT_DATES',
      trusteeId,
      appointmentId,
      tprReviewPeriodStart: '1900-04-01',
      tprReviewPeriodEnd: '1900-03-31',
      tprDue: '1900-09-15',
      tprDueYearType: 'EVEN',
      tprFrequency: 'ANNUAL',
      lastTprSubmitted: '2025-09-10',
      tprCompletionYear: 2025,
      tprCompletionStatus: 'COMPLETE',
      annualReportCompletionYear: 2025,
      annualReportCompletionStatus: 'INCOMPLETE',
      createdBy: { id: 'user-1', name: 'Mock User' },
      createdOn: '2023-02-01T00:00:00Z',
      updatedBy: { id: 'user-1', name: 'Mock User' },
      updatedOn: '2023-02-01T00:00:00Z',
    },
  };
}

async function putUpcomingKeyDates(
  _trusteeId: string,
  _appointmentId: string,
  _input: unknown,
): Promise<ResponseBody<null>> {
  return { data: null };
}

async function getTrusteeOversightAssignments(
  trusteeId: string,
): Promise<ResponseBody<TrusteeOversightAssignment[]>> {
  return {
    data: [
      {
        id: 'assignment-1',
        trusteeId,
        user: {
          id: 'attorney-1',
          name: 'John Doe',
        },
        role: CamsRole.OversightAttorney,
        createdBy: { id: 'user-1', name: 'Admin User' },
        createdOn: '2023-01-01T00:00:00Z',
        updatedBy: { id: 'user-1', name: 'Admin User' },
        updatedOn: '2023-01-01T00:00:00Z',
      },
    ],
  };
}

async function createTrusteeOversightAssignment(
  trusteeId: string,
  userId: string,
  role: OversightRoleType,
): Promise<ResponseBody<TrusteeOversightAssignment>> {
  return {
    data: {
      id: randomId(),
      trusteeId,
      user: {
        id: userId,
        name: 'John Doe',
      },
      role,
      createdBy: { id: 'user-1', name: 'Admin User' },
      createdOn: new Date().toISOString(),
      updatedBy: { id: 'user-1', name: 'Admin User' },
      updatedOn: new Date().toISOString(),
    },
  };
}

async function getSystemConfig(): Promise<ResponseBody<SystemConfigStatus>> {
  return {
    data: {
      dataflowFailureNoticeEnabled: true,
      dataflowFailureNoticeWebhookUrl: '',
      dataflowFailureNoticeWebhookStatus: 'not-configured',
    },
  };
}

async function updateSystemConfig(data: SystemConfig): Promise<ResponseBody<SystemConfigStatus>> {
  return {
    data: {
      ...data,
      dataflowFailureNoticeWebhookStatus: data.dataflowFailureNoticeWebhookUrl
        ? 'configured'
        : 'not-configured',
    },
  };
}

async function getNotificationRouting() {
  return {
    data: [
      {
        id: 'chapter-7-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['chapter:7'],
        recipientAddresses: ['chapter-7-oversight@example.test'],
        displayName: 'Chapter 7 Oversight',
      },
      {
        id: 'chapter-11-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['chapter:11'],
        recipientAddresses: ['chapter-11-oversight@example.test'],
        displayName: 'Chapter 11 Oversight',
      },
      {
        id: 'chapter-12-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['chapter:12'],
        recipientAddresses: ['chapter-12-oversight@example.test'],
        displayName: 'Chapter 12 Oversight',
      },
      {
        id: 'chapter-13-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['chapter:13'],
        recipientAddresses: ['chapter-13-oversight@example.test'],
        displayName: 'Chapter 13 Oversight',
      },
      {
        id: 'subchapter-v-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['chapter:11-subchapter-v'],
        recipientAddresses: ['subv@example.test'],
        displayName: 'Chapter 11 Subchapter V',
      },
      {
        id: '341-meeting-oversight',
        documentType: 'NOTIFICATION_ROUTING' as const,
        covers: ['category:zoom-341'],
        recipientAddresses: ['zoom-341@example.test'],
        displayName: '341 Meeting Oversight',
      },
    ] as NotificationRoutingRecord[],
  };
}

async function updateNotificationRouting(
  routingId: string,
  data: NotificationRoutingUpdateInput,
): Promise<ResponseBody<NotificationRoutingRecord>> {
  const def = NOTIFICATION_ROUTING_DEFINITIONS.find((d) => d.id === routingId);
  return {
    data: {
      id: routingId,
      documentType: 'NOTIFICATION_ROUTING' as const,
      covers: def?.covers ?? [],
      recipientAddresses: data.recipientAddresses,
      displayName: def?.displayName ?? '',
    } as NotificationRoutingRecord,
  };
}

const MockApi2 = {
  getTrustees,
  getTrustee,
  getTrusteeHistory,
  getTrusteeAppointments,
  postTrusteeAppointment,
  putTrusteeAppointment,
  getTrusteeStaff,
  getStaffMember,
  createStaffMember,
  updateStaffMember,
  deleteStaffMember,
  postTrustee,
  patchTrustee,
  deletePrivilegedIdentityUser,
  getCaseDetail,
  getCaseDocket,
  getCaseSummary,
  getCaseAssignments,
  getCaseAssociations,
  getCaseHistory,
  postCaseNote,
  putCaseNote,
  getCaseNotes,
  deleteCaseNote,
  getTrusteeCases,
  getTrusteeCaseDivisions,
  getTrusteeNotes,
  postTrusteeNote,
  putTrusteeNote,
  deleteTrusteeNote,
  getCourts,
  getMe,
  getOfficeAttorneys,
  getOfficeAssignees,
  getOffices,
  getOrders,
  searchTrustees,
  getTrusteeMatchVerifications,
  getTrusteeMatchVerificationDetail,
  getTrusteeAppointmentVerifications,
  getTrusteeAppointmentVerificationDetail,
  refreshTrusteeAppointmentVerification,
  patchTrusteeVerificationOrderApproval,
  patchTrusteeMatchManualCandidate,
  getOrderSuggestions,
  getPrivilegedIdentityUsers,
  getPrivilegedIdentityUser,
  getRoleAndOfficeGroupNames,
  getCaseAppointmentSources,
  patchCaseAppointmentSource,
  patchTransferOrderApproval,
  patchTransferOrderRejection,
  postStaffAssignments,
  putConsolidationOrderApproval,
  putConsolidationOrderRejection,
  putPrivilegedIdentityUser,
  searchCases,
  createBank,
  getBanks,
  getBank,
  updateBank,
  getBankHistory,
  getBankTrustees,
  getCamsUsers,
  getPermissionChanges,
  grantPermission,
  removePermission,
  getSoftwareList,
  createSoftware,
  getSoftware,
  getSoftwareName,
  updateSoftware,
  addAssociatedBank,
  updateBankAssociationStatus,
  getSoftwareHistory,
  getSoftwareTrusteeCounts,
  getSoftwareTrustees,
  getSoftwareBankTrustees,
  getUpcomingKeyDates,
  putUpcomingKeyDates,
  getTrusteeOversightAssignments,
  createTrusteeOversightAssignment,
  getOversightStaff,
  postCaseReload,
  getTrusteeDataReport,
  getTrusteeDataReportDifferences,
  postTrusteeDataReport,
  getCaseTrusteeAppointment,
  getNotificationRouting,
  updateNotificationRouting,
  getSystemConfig,
  updateSystemConfig,
};

export default MockApi2;
