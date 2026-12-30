// Re-export facade — preserves original import paths for consumers

export type { BreadcrumbEntry } from "./error-breadcrumbs";
export { addBreadcrumb, getBreadcrumbs } from "./error-breadcrumbs";

export type { ErrorSeverity, ErrorCategory, ErrorContext } from "./error-categories";
export {
  getNetworkContext,
  trackError,
  trackContractError,
  trackNetworkError,
  trackAuthError,
  trackGraphQLError,
  trackStorageError,
} from "./error-categories";

export type { UploadErrorCategory, UploadErrorContext } from "./error-events";
export {
  initGlobalErrorHandlers,
  trackUploadError,
  trackUploadSuccess,
  trackUploadBatchProgress,
  trackErrorBoundary,
} from "./error-events";
