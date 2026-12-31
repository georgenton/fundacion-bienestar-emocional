export function publicTrial() {
  return (process.env.APP_ENV === "development" || process.env.APP_ENV === "test") &&
    process.env.SYNTHETIC_DATA_ONLY === "true";
}
