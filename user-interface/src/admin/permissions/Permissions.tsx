import './Permissions.scss';
import { Navigate, Route, Routes } from 'react-router-dom';
import TabNavigation from '@/lib/components/cams/TabNavigation/TabNavigation';
import { CamsUsers } from './CamsUsers';
import { ChangeHistory } from './ChangeHistory';

const CAMS_USERS_PATH = '/admin/permissions/cams-users';

const PERMISSIONS_TABS = [
  { label: 'CAMS Users', to: CAMS_USERS_PATH },
  { label: 'Change History', to: '/admin/permissions/change-history' },
];

export function Permissions() {
  return (
    <div className="permissions">
      <h2 id="permissions-heading">Permissions</h2>
      <TabNavigation id="permissions-tabs" ariaLabel="Permissions" tabs={PERMISSIONS_TABS} />
      <Routes>
        <Route path="cams-users" element={<CamsUsers />} />
        <Route path="change-history" element={<ChangeHistory />} />
        <Route path="*" element={<Navigate to={CAMS_USERS_PATH} replace />} />
      </Routes>
    </div>
  );
}
