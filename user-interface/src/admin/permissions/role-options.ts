import { ComboOption } from '@/lib/components/combobox/ComboBox';
import { CamsRoleLabels, CamsRoleType, GrantableRoles } from '@common/cams/roles';

export type RoleOption = ComboOption & { value: CamsRoleType };

/** Every role a permission can grant, by label. */
export const ROLE_OPTIONS: RoleOption[] = GrantableRoles.map((role) => ({
  value: role,
  label: CamsRoleLabels[role],
})).sort((a, b) => a.label.localeCompare(b.label));
