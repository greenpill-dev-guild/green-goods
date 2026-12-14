// Keep the optional WalletConnect picker out of both browser builds. A connector that
// requests it by mistake must fail visibly instead of starting a second login flow.
export function createAppKit(): never {
  throw new Error("WalletConnect must use the Openfort wallet sheet");
}
