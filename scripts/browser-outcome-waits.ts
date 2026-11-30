// Give functional checks time to observe the browser's result or timeout message.
const observationMarginMs = 10_000;
export const pdfPreloadWaitMs = 200_000 + observationMarginMs;
export const comparisonResultWaitMs = 200_000 + 600_000 + observationMarginMs;
