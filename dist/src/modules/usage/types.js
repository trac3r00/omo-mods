export const DEFAULT_CONFIG = {
    paidPolicy: "last-resort",
    steering: true,
    routing: "priority",
    accountPriority: {},
    autopilot: true,
    reservePercent: 3,
    pauseOnServerError: true,
    pollSeconds: 300,
    statusLine: true,
    spendCap: {},
    errorPatterns: { server: [], account: [] },
    autoResumeAfterIncident: true,
};
