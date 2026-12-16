import './AdminScreen.scss';
import '@/styles/left-navigation-pane.scss';
import { MainContent } from '@/lib/components/cams/MainContent/MainContent';
import AdminScreenNavigation, { AdminNavState } from './AdminScreenNavigation';
import DocumentTitle from '@/lib/components/cams/DocumentTitle/DocumentTitle';
import LocalStorage from '@/lib/utils/local-storage';
import { CamsRole } from '@common/cams/roles';
import { PrivilegedIdentity } from './privileged-identity/PrivilegedIdentity';
import { BankruptcySoftware } from './bankruptcy-software/BankruptcySoftware';
import { BankruptcySoftwareDetail } from './bankruptcy-software/BankruptcySoftwareDetail';
import { CaseReload } from './case-reload/CaseReload';
import { Banks } from './banks/Banks';
import { BankDetail } from './banks/BankDetail';
import { NotificationRouting } from './notification-routing/NotificationRouting';
import { TrusteeTaskRegions } from './trustee-task-regions/TrusteeTaskRegions';
import { TrusteeDataReport } from './trustee-data-report/TrusteeDataReport';
import { SystemConfiguration } from './system-configuration/SystemConfiguration';
import { TrusteeDataReportDifferences } from './trustee-data-report/TrusteeDataReportDifferences';
import { Stop } from '@/lib/components/Stop';
import { Routes, Route, useLocation } from 'react-router-dom';
import { Permissions } from './permissions/Permissions';
import useFeatureFlags, {
  CAMS_ROLE_ASSIGNMENTS,
  isFlagEnabled,
  PRIVILEGED_IDENTITY_MANAGEMENT,
} from '../lib/hooks/UseFeatureFlags';

export function AdminScreen() {
  const session = LocalStorage.getSession();
  const hasInvalidPermission = !session?.user?.roles?.includes(CamsRole.SuperUser);
  const flags = useFeatureFlags();
  const location = useLocation();

  // Determine which nav item should be initially selected based on the current path
  const getInitialNavState = () => {
    if (location.pathname.includes('/admin/bankruptcy-software')) {
      return AdminNavState.BANKRUPTCY_SOFTWARE;
    }
    if (location.pathname.includes('/admin/privileged-identity')) {
      return AdminNavState.PRIVILEGED_IDENTITY;
    }
    if (location.pathname.includes('/admin/permissions')) {
      return AdminNavState.PERMISSIONS;
    }
    if (location.pathname.includes('/admin/trustee-task-regions')) {
      return AdminNavState.TRUSTEE_TASK_REGIONS;
    }
    if (location.pathname.includes('/admin/case-reload')) {
      return AdminNavState.CASE_RELOAD;
    }
    if (location.pathname.includes('/admin/banks')) {
      return AdminNavState.BANKS;
    }
    if (location.pathname.includes('/admin/notification-routing')) {
      return AdminNavState.NOTIFICATION_ROUTING;
    }
    if (location.pathname.includes('/admin/trustee-data-report')) {
      return AdminNavState.TRUSTEE_DATA_REPORT;
    }
    if (location.pathname.includes('/admin/system-configuration')) {
      return AdminNavState.SYSTEM_CONFIGURATION;
    }
    return AdminNavState.UNKNOWN;
  };

  return (
    <MainContent className="admin-screen" data-testid="admin-screen">
      <DocumentTitle name="Administration" />
      {hasInvalidPermission ? (
        <div className="grid-row">
          <div className="grid-col-12">
            <Stop
              id="forbidden-alert"
              title="Forbidden"
              message="You do not have permission to use the administrative tools in CAMS."
              asError
            ></Stop>
          </div>
        </div>
      ) : (
        <Routes>
          <Route path="banks/:bankId/*" element={<BankDetail />} />
          <Route path="bankruptcy-software/:softwareId/*" element={<BankruptcySoftwareDetail />} />
          <Route
            path="trustee-data-report/differences"
            element={<TrusteeDataReportDifferences />}
          />
          <Route
            path="*"
            element={
              <>
                <h1>Administration</h1>
                <div className="admin-content-container">
                  <div className="left-navigation-pane-container">
                    <AdminScreenNavigation initiallySelectedNavLink={getInitialNavState()} />
                  </div>
                  <div className="main-content-area">
                    <Routes>
                      {isFlagEnabled(flags, PRIVILEGED_IDENTITY_MANAGEMENT) && (
                        <Route path="privileged-identity" element={<PrivilegedIdentity />} />
                      )}
                      {isFlagEnabled(flags, CAMS_ROLE_ASSIGNMENTS) && (
                        <Route path="permissions/*" element={<Permissions />} />
                      )}
                      <Route path="trustee-task-regions" element={<TrusteeTaskRegions />} />
                      <Route path="banks" element={<Banks />} />
                      <Route path="bankruptcy-software" element={<BankruptcySoftware />} />
                      <Route path="case-reload" element={<CaseReload />} />
                      <Route path="notification-routing" element={<NotificationRouting />} />
                      <Route path="trustee-data-report" element={<TrusteeDataReport />} />
                      <Route path="system-configuration" element={<SystemConfiguration />} />
                      <Route path="*" element={<div data-testid={'no-admin-panel-selected'} />} />
                    </Routes>
                  </div>
                </div>
              </>
            }
          />
        </Routes>
      )}
    </MainContent>
  );
}
