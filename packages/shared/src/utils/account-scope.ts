/** What one chain and one account own on this device, `${chainId}:${account}`; none without an account. */
export function accountScope(chainId: number, account: string | null | undefined): string | null {
  return account ? `${chainId}:${account.toLowerCase()}` : null;
}
