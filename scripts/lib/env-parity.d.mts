type Environment = Record<string, string | undefined>;

type WarningLogger = {
  warn(message: string): void;
};

type ParityResult = {
  checked: boolean;
  missing: string[];
  empty: string[];
};

export function assertEnvParity(options: {
  app: "app" | "hub";
  env?: Environment;
  schemaPath: string;
  logger?: WarningLogger;
}): ParityResult;

export function dropVercelFrameworkVariables(env?: Environment): void;

export function clearAlphaAnalyticsKeys(env?: Environment): boolean;
