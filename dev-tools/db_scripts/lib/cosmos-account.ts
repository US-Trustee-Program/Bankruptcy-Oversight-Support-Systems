/**
 * The Cosmos account a connection string points at: the first label of its host, such as
 * cosmos-mongo-ustp-cams-dev, lowercased. Every account names its database `cams`, so only the
 * account tells the environments apart.
 */
function accountOf(connectionString: string): string | undefined {
  try {
    return new URL(connectionString).hostname.split('.')[0].toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Why a script must not write to `target`, or undefined when it may. Guards scripts that copy
 * from one account and overwrite another: the target must be a dev account other than the source.
 */
export function refuseUnlessDevAccount(target: string, source: string): string | undefined {
  const targetAccount = accountOf(target);
  if (!targetAccount) return 'cannot read the account from the target connection string';
  if (!/dev/.test(targetAccount)) {
    return `account "${targetAccount}" does not look like a dev account`;
  }
  const sourceAccount = accountOf(source);
  if (!sourceAccount) return 'cannot read the account from the source connection string';
  if (targetAccount === sourceAccount) {
    return `source and target are the same account "${targetAccount}"`;
  }
  return undefined;
}
