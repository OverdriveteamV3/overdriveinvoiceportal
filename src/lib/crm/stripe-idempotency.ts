export function shouldAllocateStripeEvent(result: { duplicate?: boolean } | null | undefined): boolean {
  return result?.duplicate !== true;
}
