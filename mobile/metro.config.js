// Lets Metro bundle the shared @wato/contracts workspace package from source.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const projectRoot = __dirname
const contractsSrc = path.resolve(projectRoot, '../packages/contracts/src')
const config = getDefaultConfig(projectRoot)

config.watchFolders = [...(config.watchFolders ?? []), contractsSrc]

const upstream = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest
  if (moduleName === '@wato/contracts') {
    return { type: 'sourceFile', filePath: path.join(contractsSrc, 'index.ts') }
  }
  const fromContracts = context.originModulePath.startsWith(contractsSrc)
  // Contracts are written for NodeNext ("./auth.js" means auth.ts) and import zod from their own workspace.
  if (fromContracts && moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    return resolve(context, moduleName.slice(0, -3), platform)
  }
  if (fromContracts && (moduleName === 'zod' || moduleName.startsWith('zod/'))) {
    return resolve({ ...context, originModulePath: path.join(projectRoot, 'index.js') }, moduleName, platform)
  }
  return resolve(context, moduleName, platform)
}

module.exports = config
