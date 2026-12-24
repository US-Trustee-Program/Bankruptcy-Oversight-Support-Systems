import { ComboOption } from '@/lib/components/combobox/ComboBox';
import { CamsRoleLabels, CamsRoles, CamsRoleType } from '@common/cams/roles';

export type RoleOption = ComboOption & { value: CamsRoleType };

/** Every role a permission can grant, by label. */
export const ROLE_OPTIONS: RoleOption[] = CamsRoles.map((role) => ({
  value: role,
  label: CamsRoleLabels[role],
})).sort((a, b) => a.label.localeCompare(b.label));
