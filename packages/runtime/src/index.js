import { readFileSync } from "node:fs";

export const runtimeVersion = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

export {
  conformanceSuiteVersion,
  protocolPackageVersion,
  protocolRelease,
  protocolReleaseDigest,
  protocolVersion
} from "@seedspec/protocol";
export { SeedSpecError, formatError } from "./errors.js";
export {
  computeFileSetDigest,
  computePackageDigest,
  computeSingleFileDigest
} from "./integrity.js";
export {
  classifyContent,
  contentWarnings,
  formatContents,
  scanPackageContents
} from "./contents.js";
export { inspectPackage, inspectSpecSource, formatInspection } from "./inspect.js";
export { flattenManifest, parseSpecSource } from "./manifest.js";
export {
  formatConformanceResult,
  runBundledConformanceSuite,
  runConformanceSuite
} from "./conformance.js";
export {
  collectDiagnostics,
  flattenPackage,
  formatDiagnostics,
  validatePackage,
  validateSpecSource
} from "./validate.js";
export {
  formatModuleFormats,
  loadBuiltInFormats,
  renderDesignTable,
  updateDesignTable
} from "./formats.js";
export {
  TRUSTED_EVIDENCE_RUNNERS,
  checkPackage,
  coverageFromInspection,
  evidenceFromEvaluation,
  formatCheck,
  loadEvidenceFile,
  parseEvidenceDocument,
  runEvaluator,
  verifyEvidence
} from "./check.js";
export {
  createLock,
  formatLock,
  formatLockVerification,
  getPackage,
  verifyLock,
  writeLock
} from "./lock.js";
export {
  DEFAULT_INSTALL_HARNESSES,
  INSTALL_HARNESSES,
  INSTALL_LOCK_FILE,
  INSTALL_LOCK_VERSION,
  SEEDSPEC_SKILL_NAME,
  formatInstalledSkills,
  formatPackageSkills,
  formatSeedSpecSkillInstall,
  formatSkillInstall,
  formatSkillRemoval,
  formatSkillVerification,
  installSeedSpecSkill,
  installSkills,
  listInstalledSkills,
  listPackageSkills,
  packageSkills,
  planSkills,
  readInstallLock,
  removeSeedSpecSkill,
  removeSkills,
  syncSkills,
  verifySkills
} from "./install.js";
export { MODULE_TYPES, collectModules, moduleTypeFromWord } from "./module-tree.js";
export {
  formatModuleList,
  formatModuleShow,
  formatModuleVerification,
  listModules,
  showModule,
  verifyModules
} from "./module-navigation.js";
export { formatRepin, repinPackage } from "./repin.js";
export { formatModuleSync, syncModules } from "./modules.js";
export { startPreviewServer } from "./preview.js";
export { initPackage, renderInitSpec, slugIdentifier } from "./init.js";
export {
  DEFAULT_PROJECT_FILE,
  PROJECT_FILE_VERSION,
  applyProjectUpdates,
  emptyProject,
  formatProject,
  loadOrCreateProject,
  loadProject,
  parseProjectDocument,
  resolveProjectFile,
  saveProject,
  validateProject
} from "./project.js";
