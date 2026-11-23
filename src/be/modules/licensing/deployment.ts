// ============================================
// This TERENCE deployment's license identity (server-side only)
// ============================================
// "Gateway mode" is ON when all four variables are set:
//   TERENCE_LICENSE_SERVER_URL  where to renew access tokens
//   TERENCE_GATEWAY_URL         the owner's protected gateway
//   TERENCE_DEPLOYMENT_ID       dep_… issued at activation
//   TERENCE_DEPLOYMENT_KEY      this deployment's PRIVATE Ed25519 JWK (secret)
//
// In gateway mode the app holds NO LiveKit / TMDB provider secrets: it asks
// the gateway for capabilities, and the gateway decides (license status,
// scopes, quota, proof of possession). Without these variables the app keeps
// its original behaviour and uses whatever provider keys it was given itself.

import { DeploymentClient } from '@/services/shared/deployment-client'
import { parsePrivateJwk } from '@/services/shared/keys'
import { logger } from '@/src/be/shared/utils/logger'

const log = logger.child({ module: 'licensing' })

let client: DeploymentClient | null | undefined

export function getDeploymentClient(): DeploymentClient | null {
  if (client !== undefined) return client
  const serverUrl = process.env.TERENCE_LICENSE_SERVER_URL
  const gatewayUrl = process.env.TERENCE_GATEWAY_URL
  const deploymentId = process.env.TERENCE_DEPLOYMENT_ID
  const key = process.env.TERENCE_DEPLOYMENT_KEY
  if (!serverUrl || !gatewayUrl || !deploymentId || !key) {
    if (serverUrl || gatewayUrl || deploymentId || key) {
      log.warn('Gateway mode is partially configured — all of TERENCE_LICENSE_SERVER_URL, TERENCE_GATEWAY_URL, TERENCE_DEPLOYMENT_ID, TERENCE_DEPLOYMENT_KEY are required')
    }
    client = null
    return client
  }
  try {
    client = new DeploymentClient({
      deploymentId,
      privateJwk: parsePrivateJwk(key),
      licenseServerUrl: serverUrl,
      gatewayUrl,
    })
  } catch {
    // Never echo the key; just say it is unusable.
    log.error('TERENCE_DEPLOYMENT_KEY is not a valid Ed25519 private JWK — gateway mode disabled')
    client = null
  }
  return client
}

export function isGatewayMode(): boolean {
  return getDeploymentClient() !== null
}

/** Test hook. */
export function resetDeploymentClientForTests() {
  client = undefined
}
