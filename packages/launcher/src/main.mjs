// 역할 세션·사용자 직접 세션을 pi SDK 위에서 실행하는 독립 프로세스다.
// 앱은 launch.json 경로만 argv 로 넘기고 프롬프트·시스템 프롬프트는 파일로 읽는다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_RESUME =
  '앱이 다시 시작되어 세션이 이어갑니다. 세션 기록을 확인하고 하던 일을 이어서 진행하세요.';
const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const RESUME_MODES = ['continue', 'custom-message'];
const MCP_RESOURCE_TOOL_NAMES = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);

/** @param {string} message @returns {never} */
function fail(message) {
  throw new Error(`launcher: ${message}`);
}

/** @param {unknown} value @param {string} label @returns {string} */
function text(value, label) {
  if (typeof value !== 'string' || value.trim() === '') fail(`${label}가 비어 있거나 문자열이 아닙니다`);
  return value;
}

/** @param {unknown} value @param {string} label @returns {string | null} */
function optionalText(value, label) {
  if (value === undefined || value === null) return null;
  return text(value, label);
}

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('객체가 아닙니다');
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} value @param {string} label @returns {string[]} */
function stringList(value, label) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    fail(`${label}는 문자열 배열이어야 합니다`);
  }
  return /** @type {string[]} */ (value);
}

/** @param {string} path @returns {unknown} */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`설정 파일을 읽지 못했습니다: ${path} (${error instanceof Error ? error.message : String(error)})`);
  }
}

/** @param {string} file @param {string} label @returns {string} */
function readTextFile(file, label) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    fail(`${label}를 읽지 못했습니다: ${file} (${error instanceof Error ? error.message : String(error)})`);
  }
}

/** @param {string[]} argv @returns {{configPath: string, dumpSystemPrompt: boolean, print: boolean}} */
function parseArgs(argv) {
  let configPath = null;
  let dumpSystemPrompt = false;
  let print = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--config') {
      configPath = argv[index + 1] ?? null;
      index += 1;
    } else if (arg.startsWith('--config=')) {
      configPath = arg.slice('--config='.length);
    } else if (arg === '--dump-system-prompt') {
      dumpSystemPrompt = true;
    } else if (arg === '--print') {
      print = true;
    } else {
      fail(`알 수 없는 인자입니다: ${arg}`);
    }
  }
  if (configPath === null || configPath.trim() === '') fail('--config 경로가 필요합니다');
  return { configPath, dumpSystemPrompt, print };
}

/** @typedef {{role: string, cwd: string, agentDir: string, sessionId: string | null, sessionFile: string | null, systemPromptPath: string | null, firstPromptPath: string | null, model: string | null, thinking: string, resume: {mode: string, message: string | null} | null, ctx: {dataDir: string, projectDir: string, groupDir: string, stateDir: string}, resources: {skills: string[], extensions: string[], mcp: string[]}, userDirect: boolean}} LaunchConfig */

/** @param {unknown} raw @returns {LaunchConfig} */
function parseConfig(raw) {
  const value = record(raw);
  const role = text(value['role'], 'role');
  const cwd = text(value['cwd'], 'cwd');
  const agentDir = text(value['agentDir'], 'agentDir');
  const sessionId = optionalText(value['sessionId'], 'sessionId');
  const sessionFile = optionalText(value['sessionFile'], 'sessionFile');
  const systemPromptPath = optionalText(value['systemPromptPath'], 'systemPromptPath');
  const firstPromptPath = optionalText(value['firstPromptPath'], 'firstPromptPath');
  const model = optionalText(value['model'], 'model');
  const thinking =
    value['thinking'] === undefined || value['thinking'] === null ? 'off' : text(value['thinking'], 'thinking');
  if (!THINKING.includes(thinking)) fail(`thinking 값이 맞지 않습니다: ${thinking}`);

  const ctxValue = record(value['ctx']);
  if (typeof ctxValue['groupDir'] !== 'string') fail('ctx.groupDir는 문자열이어야 합니다');
  const ctx = {
    dataDir: text(ctxValue['dataDir'], 'ctx.dataDir'),
    projectDir: (() => { if (typeof ctxValue['projectDir'] !== 'string') fail('ctx.projectDir는 문자열이어야 합니다'); return ctxValue['projectDir']; })(),
    groupDir: /** @type {string} */ (ctxValue['groupDir']),
    stateDir: text(ctxValue['stateDir'], 'ctx.stateDir'),
  };

  const resourcesValue = value['resources'] === undefined ? {} : record(value['resources']);
  const resources = {
    skills: stringList(resourcesValue['skills'] ?? [], 'resources.skills'),
    extensions: stringList(resourcesValue['extensions'] ?? [], 'resources.extensions'),
    mcp: stringList(resourcesValue['mcp'] ?? [], 'resources.mcp'),
  };

  /** @type {{mode: string; message: string | null} | null} */
  let resume = null;
  if (value['resume'] !== undefined && value['resume'] !== null) {
    const resumeValue = record(value['resume']);
    const mode = text(resumeValue['mode'], 'resume.mode');
    if (!RESUME_MODES.includes(mode)) fail(`resume.mode 값이 맞지 않습니다: ${mode}`);
    const message = optionalText(resumeValue['message'], 'resume.message');
    resume = { mode, message };
  }
  if (resume !== null && sessionFile === null) fail('resume에는 sessionFile이 필요합니다');

  const userDirect = value['userDirect'] === true || role === 'user-direct';
  return {
    role,
    cwd,
    agentDir,
    sessionId,
    sessionFile,
    systemPromptPath,
    firstPromptPath,
    model,
    thinking,
    resume,
    ctx,
    resources,
    userDirect,
  };
}

/** 런처가 물려받은 PI_*·GRAPH_PI_* 환경을 지우고 앱 격리 경로만 다시 심는다. @param {string} agentDir @param {string} sessionDir */
function isolateEnv(agentDir, sessionDir) {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('PI_') || key.startsWith('GRAPH_PI_')) delete process.env[key];
  }
  process.env['PI_CODING_AGENT_DIR'] = agentDir;
  process.env['PI_CODING_AGENT_SESSION_DIR'] = sessionDir;
  process.env['PI_SKIP_VERSION_CHECK'] = '1';
}

async function main() {
  const { configPath, dumpSystemPrompt, print } = parseArgs(process.argv.slice(2));
  const parsed = parseConfig(readJson(configPath));
  /** @type {LaunchConfig} */
  const cfg = parsed;
  const sessionDir = join(cfg.ctx.dataDir, 'pi', 'sessions');
  isolateEnv(cfg.agentDir, sessionDir);

  const RT = await import('@earendil-works/pi-coding-agent');
  const {
    ModelRuntime,
    SettingsManager,
    SessionManager,
    InteractiveMode,
    createAgentSessionServices,
    createAgentSessionFromServices,
    createAgentSessionRuntime,
    createMcpExtension,
    runPrintMode,
  } = RT;
  const { createHarnessTools } = await import('../../harness/src/tools/index.ts');
  const { resolveLauncherResources } = await import('./resources.ts');
  const { activeToolNames, ROLE_DEFINITIONS } = await import('../../../src/main/roles/definitions.ts');
  const { guardDecision } = await import('../../harness/src/wiki/guard.ts');

  const isRole = !cfg.userDirect;
  if (isRole && !(cfg.role in ROLE_DEFINITIONS)) fail(`역할이 맞지 않습니다: ${cfg.role}`);
  const roleResources = isRole ? await resolveLauncherResources(cfg.agentDir, cfg.resources) : null;

  const systemMd = cfg.systemPromptPath === null ? null : readTextFile(cfg.systemPromptPath, '시스템 프롬프트');
  const firstPrompt = cfg.firstPromptPath === null ? null : readTextFile(cfg.firstPromptPath, '첫 프롬프트');

  const modelRuntime = await ModelRuntime.create({
    authPath: join(cfg.ctx.dataDir, 'pi', 'auth.json'),
    modelsPath: join(cfg.ctx.dataDir, 'pi', 'models.json'),
  });
  const settingsManager = SettingsManager.create(cfg.cwd, cfg.agentDir, { projectTrusted: false });

  /** @type {any} */
  let model;
  if (cfg.model !== null && cfg.model.trim() !== '') {
    const slash = cfg.model.indexOf('/');
    if (slash <= 0 || slash === cfg.model.length - 1) fail(`모델 id 형식이 맞지 않습니다: ${cfg.model}`);
    model = modelRuntime.getModel(cfg.model.slice(0, slash), cfg.model.slice(slash + 1));
    if (model === undefined) fail(`모델을 찾지 못했습니다: ${cfg.model}`);
  }

  const sessionManager =
    cfg.sessionFile === null
      ? SessionManager.create(cfg.cwd, sessionDir, cfg.sessionId === null ? undefined : { id: cfg.sessionId })
      : SessionManager.open(cfg.sessionFile, sessionDir, cfg.cwd);
  const sessionId = cfg.sessionId ?? sessionManager.getSessionId?.() ?? '';

  /** @type {string[] | null} */
  const expectedTools = isRole ? activeToolNames(/** @type {any} */ (cfg.role)) : null;
  const allowedMcpPrefixes = isRole ? (cfg.resources?.mcp ?? []).map((name) => `mcp__${name}__`) : [];
  const selectedTools = expectedTools === null ? null : [...expectedTools, ...allowedMcpPrefixes.map((prefix) => `${prefix}*`)];
  /** @param {any} pi */
  const guardFactory = (pi) => {
    pi.on('tool_call', (/** @type {{toolName: string, input: unknown}} */ event) =>
      guardDecision(
        event.toolName,
        event.input,
        {
          dataDir: cfg.ctx.dataDir,
          projectDir: cfg.ctx.projectDir === '' ? null : cfg.ctx.projectDir,
          groupDir: cfg.ctx.groupDir === '' ? null : cfg.ctx.groupDir,
        },
        cfg.role,
      ),
    );
  };
  const extensionFactories = [guardFactory];
  if (roleResources !== null && roleResources.mcp !== null) {
    const mcpConfig = roleResources.mcp;
    extensionFactories.push(createMcpExtension({ loadConfig: () => mcpConfig }));
  }
  const resourceLoaderOptions = isRole
    ? {
        systemPromptOverride: () => systemMd ?? '',
        appendSystemPromptOverride: () => [],
        noContextFiles: true,
        noSkills: true,
        noExtensions: true,
        additionalSkillPaths: roleResources?.skillPaths ?? [],
        additionalExtensionPaths: roleResources?.extensionPaths ?? [],
        extensionFactories,
      }
    : systemMd === null
      ? {}
      : { systemPromptOverride: () => systemMd };

  const customTools = isRole
    ? createHarnessTools({
        dataDir: cfg.ctx.dataDir,
        projectDir: cfg.ctx.projectDir,
        groupDir: cfg.ctx.groupDir,
        stateDir: cfg.ctx.stateDir,
        role: /** @type {import('../../harness/src/tools/define-tool.ts').ToolRole} */ (cfg.role),
        sessionId,
        cwd: cfg.cwd,
      })
    : [];

  /** @param {any} runtimeOptions */
  const createRuntime = async (runtimeOptions) => {
    const services = await createAgentSessionServices({
      cwd: runtimeOptions.cwd,
      agentDir: runtimeOptions.agentDir,
      modelRuntime,
      settingsManager,
      resourceLoaderOptions,
    });
    /** @type {Record<string, unknown>} */
    const sessionOptions = {
      services,
      sessionManager: runtimeOptions.sessionManager,
      sessionStartEvent: runtimeOptions.sessionStartEvent,
      model,
      thinkingLevel: cfg.thinking,
      customTools,
    };
    if (isRole) sessionOptions['tools'] = selectedTools;
    const created = await createAgentSessionFromServices(/** @type {any} */ (sessionOptions));
    if (expectedTools !== null) {
      const actual = created.session.getActiveToolNames();
      const nonMcp = actual.filter((name) => !name.startsWith('mcp__') && !MCP_RESOURCE_TOOL_NAMES.has(name));
      const baseEqual =
        nonMcp.length === expectedTools.length && nonMcp.every((name, index) => name === expectedTools[index]);
      const mcpAllowed = actual
        .filter((name) => name.startsWith('mcp__'))
        .every((name) => allowedMcpPrefixes.some((prefix) => name.startsWith(prefix)));
      if (!baseEqual || !mcpAllowed) {
        fail(`active tools mismatch (expected ${expectedTools.join(', ')}, got ${actual.join(', ')})`);
      }
    }
    return { ...created, services, diagnostics: services.diagnostics };
  };

  let runtime = null;
  let resumePromise = null;
  let interactive = null;
  try {
    runtime = await createAgentSessionRuntime(/** @type {any} */ (createRuntime), {
      cwd: cfg.cwd,
      agentDir: cfg.agentDir,
      sessionManager,
    });

    if (dumpSystemPrompt) {
      process.stdout.write(`${runtime.session.systemPrompt}\n`);
      return;
    }

    if (print) {
      if (cfg.resume !== null) fail('--print 모드는 resume 설정을 지원하지 않습니다');
      process.exitCode = await runPrintMode(runtime, {
        mode: 'text',
        ...(firstPrompt === null ? {} : { initialMessage: firstPrompt }),
      });
      return;
    }

    if (cfg.resume !== null) {
      const resume = cfg.resume;
      resumePromise = (async () => {
        if (resume.mode === 'continue') await runtime.session.agent.continue();
        else {
          await runtime.session.sendCustomMessage(
            {
              customType: 'app-resume',
              content: resume.message ?? DEFAULT_RESUME,
              display: false,
            },
            { triggerTurn: true },
          );
        }
      })();
      resumePromise.catch((error) => {
        process.stderr.write(
          `launcher: 이어하기 실패: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
        );
        process.exitCode = 1;
      });
    }

    const interactiveOptions =
      cfg.resume === null && firstPrompt !== null ? { initialMessage: firstPrompt } : {};
    interactive = new InteractiveMode(/** @type {any} */ (runtime), interactiveOptions);
    await interactive.run();
    if (resumePromise !== null) await resumePromise;
  } finally {
    if (runtime !== null) {
      try {
        await runtime.dispose();
      } catch (error) {
        process.stderr.write(`launcher: 정리 실패: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
      }
    }
    await settingsManager.flush();
    await modelRuntime.settleCredentialWrites();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
