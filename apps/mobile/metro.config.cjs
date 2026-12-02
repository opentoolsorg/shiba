const fs = require("node:fs");
const path = require("node:path");
const { getDefaultConfig } = require("@expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");
const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

const sdkSource = path.resolve(workspaceRoot, "packages/sdk/src/index.ts");
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "@shiba/sdk") {
    return { type: "sourceFile", filePath: sdkSource };
  }
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    if (!moduleName.endsWith(".js") || !moduleName.startsWith(".")) throw error;
    const tsName = `${moduleName.slice(0, -3)}.ts`;
    const tsPath = path.resolve(path.dirname(context.originModulePath), tsName);
    if (!fs.existsSync(tsPath)) throw error;
    return context.resolveRequest(context, tsName, platform);
  }
};

module.exports = config;
