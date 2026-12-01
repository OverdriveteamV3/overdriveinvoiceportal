export function newQuoteFlowEnabled(): boolean {
  return process.env.NEW_QUOTE_FLOW?.trim() === "1";
}
