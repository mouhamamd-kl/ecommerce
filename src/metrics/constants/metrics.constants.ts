export const METRICS_CONFIG = {
  AGENT_PORT: 9000,
  UPDATE_INTERVAL_MS: 1000,
  MAX_RESPONSE_SAMPLES: 50,

  // Normalization ceilings (0-100 scale)
  CEILINGS: {
    MAX_NETWORK_MBPS: 1000, // 1 Gbps
    SLA_RESPONSE_MS: 500,   // 500ms max latency
    MAX_CONNECTIONS: 1000,  // Max concurrent connections
  },

  // Formula weights & constants
  FORMULA: {
    W_CPU: 0.30,
    W_MEM: 0.20,
    W_NET: 0.15,
    W_RES: 0.25,
    W_CON: 0.10,
    K: 2560,
    EPSILON: 10,
  },
} as const;
