export interface PermissionOverrideItem {
  code: string;
  effect: string;
}

/**
 * Computes effective permission set for a user:
 * Effective = (Union of Role Permissions ∪ User GRANT Overrides) \ User DENY Overrides.
 * DENY always takes precedence over role grants.
 */
export function resolveEffectivePermissions(
  rolePermissionCodes: Iterable<string>,
  overrides: PermissionOverrideItem[]
): Set<string> {
  const effective = new Set<string>(rolePermissionCodes);
  for (const ov of overrides) {
    if (ov.effect === "GRANT") effective.add(ov.code);
  }
  for (const ov of overrides) {
    if (ov.effect === "DENY") effective.delete(ov.code);
  }
  return effective;
}
