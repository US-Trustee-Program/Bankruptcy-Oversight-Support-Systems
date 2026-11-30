import { ComboOption } from '@/lib/components/combobox/ComboBox';
import { UstpOfficeDetails } from '@common/cams/offices';
import { ALL_SCOPE, scopeLabel, ScopeFilter } from '@common/cams/user-access';

/** A grant or filter scope, with ALL_SCOPE for "every region" or "every office". */
export type Scope = ScopeFilter;

export type ScopeOption = ComboOption & { scope: Scope };

// The picker uses the ALL_SCOPE sentinel for "every region/office"; scopeLabel expects null.
function labelFor(regionId: string, officeCode: string, officeName?: string): string {
  const scope = {
    regionId: regionId === ALL_SCOPE ? null : regionId,
    officeCode: officeCode === ALL_SCOPE ? null : officeCode,
  };
  return scopeLabel(scope, officeName);
}

/**
 * "All Regions", then each region in number order: "Region N - All Offices" when the region has
 * more than one office, followed by its offices by name. Each option carries the grant's path
 * segments. Labels share scopeLabel with the replaced-permission alert, so the two always agree.
 */
export function toScopeOptions(offices: UstpOfficeDetails[]): ScopeOption[] {
  const byRegion = new Map<string, UstpOfficeDetails[]>();
  for (const office of offices) {
    byRegion.set(office.regionId, [...(byRegion.get(office.regionId) ?? []), office]);
  }
  const regionIds = [...byRegion.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  const options: ScopeOption[] = [
    {
      value: ALL_SCOPE,
      label: labelFor(ALL_SCOPE, ALL_SCOPE),
      scope: { regionId: ALL_SCOPE, officeCode: ALL_SCOPE },
    },
  ];
  for (const regionId of regionIds) {
    const regionOffices = byRegion
      .get(regionId)!
      .sort((a, b) => a.officeName.localeCompare(b.officeName));
    if (regionOffices.length > 1) {
      options.push({
        value: `region-${regionId}`,
        label: labelFor(regionId, ALL_SCOPE),
        scope: { regionId, officeCode: ALL_SCOPE },
      });
    }
    for (const office of regionOffices) {
      options.push({
        value: office.officeCode,
        label: labelFor(regionId, office.officeCode, office.officeName),
        scope: { regionId, officeCode: office.officeCode },
      });
    }
  }
  return options;
}

/**
 * The option for each scope, in the order given. A scope with no option (an office no longer in the
 * list, say) is left out.
 */
export function optionsFor(scopes: Scope[], options: ScopeOption[]): ScopeOption[] {
  return scopes
    .map((scope) =>
      options.find(
        (option) =>
          option.scope.regionId === scope.regionId && option.scope.officeCode === scope.officeCode,
      ),
    )
    .filter((option): option is ScopeOption => option !== undefined);
}
