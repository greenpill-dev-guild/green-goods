// Client initialization & status
export {
  initializeIpfs,
  initializeIpfsFromEnv,
  getIpfsInitStatus,
  IPFS_FALLBACK_GATEWAYS,
} from "./client";

// Upload functions & context types
export {
  type FileUploadContext,
  type IpfsPinner,
  ipfsPinner,
  type JsonUploadContext,
  uploadFileToIPFS,
  uploadJSONToIPFS,
} from "./upload";

export { createGatewayChain, type IpfsGateway, type IpfsReadOptions } from "./gateway";

// Resolution, parsing, fetching
export {
  canonicalizeIPFSIdentifier,
  getFileByHash,
  getIPFSFallbackGateways,
  getJsonByHash,
  parseIPFSReference,
  resolveAvatarUrl,
  resolveImageUrl,
  resolveIPFSUrl,
} from "./resolve";
