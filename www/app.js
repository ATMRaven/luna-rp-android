/* -------------------------------------------------------------
   Luna RP Web App - Mobile-First Client State & Interactions
   ------------------------------------------------------------- */

const DEFAULT_CLOUD_API_BASE = 'https://luna-rp.atmr.workers.dev';
const APK_MANIFEST_URL = 'https://github.com/ATMRaven/luna-rp-android/releases/latest/download/latest.json';
const DEFAULT_AVATAR = '/avatars/luna-thumb.jpg';
const DEFAULT_MODEL_ID = 'nvidia/nemotron-3-ultra-550b-a55b';
const ASSISTANT_CHAR_ID = '__assistant__';

const ASSISTANT_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>';

const ASSISTANT_STARTERS = [
    {
        label: 'Roleplay scene',
        text: 'Let\'s start a roleplay. Setting: [describe the place & mood]. You play [character name, personality & look]. I play [my character]. Rules: stay in character, vivid *actions* and "dialogue", never speak or act for me. Start the opening scene.'
    },
    {
        label: 'Create a character',
        text: 'Help me design a detailed roleplay character (name, appearance, voice, backstory, strengths/flaws, and a few strong opening hooks).'
    },
    {
        label: 'Worldbuild / brainstorm',
        text: 'Let\'s brainstorm a story setting together before we begin roleplaying. Ask me a few quick questions to dial in the genre, tone, and rules.'
    }
];

function getDefaultSessionConfig(mode = 'character', startEmpty = false) {
    if (mode === 'assistant') {
        return {
            title: '',
            stylePreset: 'adaptive',
            systemPrompt: '',
            includePersona: false,
            includeCardScenario: false
        };
    }
    return {
        title: '',
        stylePreset: 'adaptive',
        systemPrompt: '',
        includePersona: true,
        includeCardScenario: !startEmpty
    };
}

function normalizeSessionConfig(raw, mode = 'character', startEmpty = false) {
    const defaults = getDefaultSessionConfig(mode, startEmpty);
    const src = raw && typeof raw === 'object' ? raw : {};
    const allowedStyles = ['adaptive', 'roleplay', 'storyteller', 'chat'];
    return {
        title: String(src.title || '').slice(0, 80),
        stylePreset: allowedStyles.includes(src.stylePreset) ? src.stylePreset : defaults.stylePreset,
        systemPrompt: String(src.systemPrompt || '').slice(0, 8000),
        includePersona: typeof src.includePersona === 'boolean' ? src.includePersona : defaults.includePersona,
        includeCardScenario: typeof src.includeCardScenario === 'boolean' ? src.includeCardScenario : defaults.includeCardScenario
    };
}

function isAssistantMode() {
    return state.activeMode === 'assistant' || state.activeCharId === ASSISTANT_CHAR_ID || !state.activeChar;
}

function getActiveDisplayName() {
    if (isAssistantMode()) return 'Assistant';
    return state.activeChar?.name || 'Character';
}

function getSessionDisplayTitle(sess) {
    const customTitle = String(sess?.config?.title || sess?.title || '').trim();
    if (customTitle) return customTitle;
    const isAssist = sess?.mode === 'assistant' || sess?.charId === ASSISTANT_CHAR_ID;
    if (isAssist) {
        const firstUser = (sess?.messages || []).find(m => m.role === 'user' && !m.isError && String(m.content || '').trim());
        if (firstUser) {
            const clean = firstUser.content.replace(/\s+/g, ' ').trim();
            return clean.length > 38 ? `${clean.slice(0, 38)}…` : clean;
        }
        return 'Assistant Chat';
    }
    const charObj = state.characters.find(c => c._id === sess?.charId);
    return charObj?.name || sess?.charId || 'Character';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function isNativeApp() {
    try {
        return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    } catch {
        return false;
    }
}

const API_BASE = isNativeApp() ? DEFAULT_CLOUD_API_BASE : '';

function apiUrl(path) {
    if (!path) return path;
    if (/^https?:\/\//i.test(path)) return path;
    return `${API_BASE}${path}`;
}

const STORAGE_SESSIONS = 'luna_rp_sessions_v2';
const STORAGE_ACTIVE_SESSION = 'luna_rp_active_session_v2';
const STORAGE_LEGACY_CHAT = 'luna_rp_chat_history_v1';
const STORAGE_PERSONA = 'luna_rp_user_persona_v1';
const STORAGE_SETTINGS = 'luna_rp_settings_v1';

const state = {
    models: [],
    characters: [],
    activeChar: null,
    activeCharId: 'luna',
    activeMode: 'character',
    activeStartEmpty: false,
    activeScenarioIdx: 0,
    activeSessionConfig: getDefaultSessionConfig('character', false),
    newChatSelectedCharId: 'luna',
    activeModelId: DEFAULT_MODEL_ID,
    useCustomApi: false,
    temperature: 0.85,
    maxTokens: 1024,
    customApi: { url: '', key: '', model: '' },
    userPersona: {
        name: 'Aymen',
        description: "Luna's loving boyfriend and Favorite Person. Gentle, grounding, deeply affectionate, protective during her anxiety spirals."
    },
    sessions: {},
    activeSessionId: null,
    messages: [],
    diskScenes: [],
    isStreaming: false,
    abortController: null,
    editingMsgId: null,
    scenePromptMsgId: null,
    sceneGeneratingIds: new Set(),
    sessionSearchQuery: '',
    confirmCallback: null,
    lightboxFilename: null,
    lightboxDeletable: false
};

// DOM Elements
const chatMessagesEl = document.getElementById('chat-messages');
const chatViewportEl = document.getElementById('chat-viewport');
const chatInputEl = document.getElementById('chat-input');
const btnSendEl = document.getElementById('btn-send');
const iconSendEl = document.getElementById('icon-send');
const iconStopEl = document.getElementById('icon-stop');
const btnScrollBottomEl = document.getElementById('btn-scroll-bottom');
const btnQuickIllustrateEl = document.getElementById('btn-quick-illustrate');

const activeModelNameEl = document.getElementById('active-model-name');
const activeModelDotEl = document.getElementById('active-model-dot');
const headerAvatarEl = document.getElementById('header-avatar');
const headerAssistantIconEl = document.getElementById('header-assistant-icon');
const headerCharNameEl = document.getElementById('header-char-name');
const headerScenarioBadgeEl = document.getElementById('header-scenario-badge');
const headerStatusTextEl = document.getElementById('header-status-text');

const lightboxModalEl = document.getElementById('lightbox-modal');
const lightboxImgEl = document.getElementById('lightbox-img');
const lightboxPromptEl = document.getElementById('lightbox-prompt');
const lightboxDownloadEl = document.getElementById('lightbox-download');
const lightboxCloseEl = document.getElementById('lightbox-close');
const lightboxDeleteEl = document.getElementById('lightbox-delete');

let toastTimer = null;
let saveDebounceTimer = null;
let scrollRafId = null;
let streamRenderRafId = null;
let lastNativeBackAt = 0;
let idCounter = 0;
let quotaWarned = false;
let overlayStack = [];
let lastFocusedBeforeOverlay = new Map();
let isClosingViaPopstate = false;

// Utilities
function genId(prefix = 'id') {
    idCounter = (idCounter + 1) % 100000;
    return `${prefix}-${Date.now()}-${idCounter}`;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url) {
    try {
        const parsed = new URL(String(url || ''));
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

function sanitizeFilename(name) {
    return String(name || 'character')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'character';
}

function formatTime(ts) {
    if (!ts) return '';
    try {
        return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
        return '';
    }
}

function showToast(message, duration = 2600) {
    const toast = document.getElementById('toast-banner');
    toast.textContent = message;
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), duration);
}

function showConfirm(title, message, onConfirm, confirmLabel = 'Confirm') {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    document.getElementById('btn-confirm-ok').textContent = confirmLabel;
    state.confirmCallback = onConfirm;
    openOverlay('modal-confirm');
}

async function copyText(text) {
    const value = String(text || '');
    if (!value) return false;
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(value);
            return true;
        } catch {
            // Fall through to legacy copy
        }
    }
    try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch {
        return false;
    }
}

function isNearBottom(threshold = 140) {
    return (chatViewportEl.scrollHeight - chatViewportEl.scrollTop - chatViewportEl.clientHeight) <= threshold;
}

function scrollToBottom(smooth = true) {
    if (scrollRafId) cancelAnimationFrame(scrollRafId);
    scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null;
        chatViewportEl.scrollTo({
            top: chatViewportEl.scrollHeight,
            behavior: smooth ? 'smooth' : 'auto'
        });
    });
}

function abortActiveStream() {
    if (state.abortController) {
        state.abortController.abort();
        state.abortController = null;
    }
    if (streamRenderRafId) {
        cancelAnimationFrame(streamRenderRafId);
        streamRenderRafId = null;
    }
}

// 1. Initialization
async function init() {
    registerServiceWorker();
    setupMobileViewportFix();
    initNativeCapacitorBridge();
    loadLocalSettings();
    setupEventListeners();
    setupTextareaAutoResize();
    renderStartupLoading();
    const splashFallbackTimer = setTimeout(hideNativeSplash, 2500);
    try {
        await Promise.all([fetchConfig(), fetchCharacters()]);
        if (state.characters.length > 0 || state.activeMode === 'assistant') {
            renderChat(true);
        }
    } finally {
        clearTimeout(splashFallbackTimer);
        hideNativeSplash();
    }
}

function renderStartupLoading() {
    chatMessagesEl.innerHTML = `
        <div class="startup-skeleton" aria-label="Loading conversation">
            <div class="startup-line wide"></div>
            <div class="startup-line"></div>
            <div class="startup-line short"></div>
        </div>
    `;
}

function renderStartupError(message) {
    chatMessagesEl.innerHTML = `
        <div class="startup-error">
            <p>${escapeHtml(message || 'Unable to load characters right now.')}</p>
            <button type="button" class="btn-primary-outline" id="btn-retry-init">Retry</button>
        </div>
    `;
    document.getElementById('btn-retry-init')?.addEventListener('click', async () => {
        renderStartupLoading();
        await Promise.all([fetchConfig(), fetchCharacters()]);
        if (state.characters.length > 0) renderChat();
    });
}

function registerServiceWorker() {
    if (!isNativeApp() && 'serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
}

function hideNativeSplash() {
    try {
        window.Capacitor?.Plugins?.SplashScreen?.hide?.();
    } catch {}
}

function initNativeCapacitorBridge() {
    if (!isNativeApp()) return;
    const cap = window.Capacitor;
    const AppPlugin = cap?.Plugins?.App;
    const KeyboardPlugin = cap?.Plugins?.Keyboard;
    const StatusBarPlugin = cap?.Plugins?.StatusBar;

    try {
        StatusBarPlugin?.setStyle?.({ style: 'DARK' });
        StatusBarPlugin?.setBackgroundColor?.({ color: '#0c0d0e' });
    } catch {}

    if (AppPlugin) {
        AppPlugin.addListener('backButton', async () => {
            if (overlayStack.length > 0) {
                closeOverlay(overlayStack[overlayStack.length - 1]);
                return;
            }
            if (document.activeElement === chatInputEl) {
                chatInputEl.blur();
                try { await KeyboardPlugin?.hide?.(); } catch {}
                return;
            }
            const now = Date.now();
            if (now - lastNativeBackAt < 2000) {
                AppPlugin.exitApp();
            } else {
                lastNativeBackAt = now;
                showToast('Press back again to exit');
            }
        });

        checkNativeApkUpdate(true);
        let lastCheck = Date.now();
        AppPlugin.addListener('appStateChange', (s) => {
            if (s.isActive && Date.now() - lastCheck > 3600000) {
                lastCheck = Date.now();
                checkNativeApkUpdate(true);
            }
        });
    }

    document.addEventListener('check-for-updates', () => {
        checkNativeApkUpdate(false);
    });
}

function bytesToBase64(bytes) {
    // 3-byte aligned chunking avoids huge intermediate strings and btoa alignment errors
    const chunkSize = 0x5ff4; // multiple of 3 (24564)
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        let bin = '';
        for (let j = 0; j < sub.length; j += 1) {
            bin += String.fromCharCode(sub[j]);
        }
        parts.push(btoa(bin));
    }
    return parts.join('');
}

async function checkNativeApkUpdate(silent = true) {
    if (!isNativeApp()) return;
    const cap = window.Capacitor;
    const AppPlugin = cap?.Plugins?.App;
    const FilesystemPlugin = cap?.Plugins?.Filesystem;
    const ApkInstallerPlugin = cap?.Plugins?.ApkInstaller;
    if (!AppPlugin) return;

    try {
        const info = await AppPlugin.getInfo();
        const currentCode = parseInt(info.build, 10) || 1;
        const res = await fetch(`${APK_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) {
            if (!silent) showToast('No newer APK release available yet');
            return;
        }
        const manifest = await res.json();
        if (!manifest?.versionCode || manifest.versionCode <= currentCode) {
            if (!silent) showToast(`You are on the latest version (v${info.version})`);
            return;
        }

        showConfirm(
            `Update Available (v${manifest.versionName})`,
            manifest.releaseNotes || 'A new signed APK update is ready to install.',
            async () => {
                if (!ApkInstallerPlugin || !FilesystemPlugin) {
                    window.open(manifest.apkUrl, '_system');
                    return;
                }
                try {
                    const perm = await ApkInstallerPlugin.canRequestPackageInstalls();
                    if (!perm?.value) {
                        showToast('Allow unknown app installs for Luna RP, then retry');
                        await ApkInstallerPlugin.openInstallPermissionSettings();
                        return;
                    }
                    showToast('Downloading APK update...');
                    const dlRes = await fetch(manifest.apkUrl);
                    if (!dlRes.ok) throw new Error(`HTTP ${dlRes.status}`);
                    const buf = await dlRes.arrayBuffer();
                    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
                    const shaHex = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
                    if (manifest.sha256 && shaHex.toLowerCase() !== manifest.sha256.toLowerCase()) {
                        throw new Error('APK checksum mismatch');
                    }
                    const writeRes = await FilesystemPlugin.writeFile({
                        path: `update-${manifest.versionCode}.apk`,
                        data: bytesToBase64(new Uint8Array(buf)),
                        directory: 'CACHE'
                    });
                    showToast('Android will ask you to confirm installation.');
                    await ApkInstallerPlugin.installApk({ filePath: writeRes.uri });
                } catch (err) {
                    showToast(`Update failed: ${err.message}`);
                }
            },
            'Update Now'
        );
    } catch (err) {
        if (!silent) showToast(`Update check failed: ${err.message}`);
    }
}

function setupMobileViewportFix() {
    const updateHeight = () => {
        if (window.visualViewport) {
            document.documentElement.style.setProperty('--vvh', `${window.visualViewport.height}px`);
            if (document.activeElement === chatInputEl && isNearBottom(220)) {
                scrollToBottom(false);
            }
        }
    };
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', updateHeight);
        updateHeight();
    }
}

function loadLocalSettings() {
    try {
        const savedPersona = localStorage.getItem(STORAGE_PERSONA);
        if (savedPersona) {
            const parsedPersona = JSON.parse(savedPersona);
            if (parsedPersona && typeof parsedPersona === 'object') {
                state.userPersona = {
                    name: String(parsedPersona.name || 'Aymen'),
                    description: String(parsedPersona.description || '')
                };
            }
        }

        const savedSettings = localStorage.getItem(STORAGE_SETTINGS);
        if (savedSettings) {
            const parsed = JSON.parse(savedSettings);
            state.activeModelId = parsed.activeModelId || DEFAULT_MODEL_ID;
            state.useCustomApi = Boolean(parsed.useCustomApi);
            if (typeof parsed.temperature === 'number' && Number.isFinite(parsed.temperature)) {
                state.temperature = parsed.temperature;
            }
            if (typeof parsed.maxTokens === 'number' && Number.isFinite(parsed.maxTokens)) {
                state.maxTokens = parsed.maxTokens;
            }
            state.customApi = parsed.customApi || state.customApi;
            state.activeCharId = parsed.activeCharId || 'luna';
            state.activeMode = parsed.activeMode === 'assistant' || state.activeCharId === ASSISTANT_CHAR_ID ? 'assistant' : 'character';
            state.activeStartEmpty = Boolean(parsed.activeStartEmpty);
            state.activeScenarioIdx = typeof parsed.activeScenarioIdx === 'number' ? parsed.activeScenarioIdx : 0;
            state.activeSessionConfig = normalizeSessionConfig(parsed.activeSessionConfig, state.activeMode, state.activeStartEmpty);
        }

        const savedSessions = localStorage.getItem(STORAGE_SESSIONS);
        if (savedSessions) {
            state.sessions = JSON.parse(savedSessions) || {};
            // Clean empty corrupted sessions
            for (const [sid, sess] of Object.entries(state.sessions)) {
                if (!sess || !Array.isArray(sess.messages) || sess.messages.length === 0) {
                    delete state.sessions[sid];
                }
            }
            state.activeSessionId = localStorage.getItem(STORAGE_ACTIVE_SESSION);
        } else {
            const legacyChat = localStorage.getItem(STORAGE_LEGACY_CHAT);
            if (legacyChat) {
                const legacyMsgs = JSON.parse(legacyChat);
                if (Array.isArray(legacyMsgs) && legacyMsgs.length > 0) {
                    const sid = genId('sess');
                    state.sessions[sid] = {
                        id: sid,
                        charId: state.activeCharId,
                        scenarioIdx: state.activeScenarioIdx,
                        updatedAt: Date.now(),
                        messages: legacyMsgs
                    };
                    state.activeSessionId = sid;
                }
            }
        }
    } catch (e) {
        console.warn('Failed loading local state:', e);
    }
}

function saveLocalState() {
    try {
        if (state.activeSessionId && state.messages.length > 0) {
            state.sessions[state.activeSessionId] = {
                id: state.activeSessionId,
                mode: state.activeMode,
                startEmpty: Boolean(state.activeStartEmpty),
                charId: state.activeMode === 'assistant' ? ASSISTANT_CHAR_ID : state.activeCharId,
                scenarioIdx: state.activeStartEmpty ? -1 : state.activeScenarioIdx,
                config: normalizeSessionConfig(state.activeSessionConfig, state.activeMode, state.activeStartEmpty),
                updatedAt: Date.now(),
                messages: state.messages
            };
        } else if (state.activeSessionId && state.sessions[state.activeSessionId]) {
            delete state.sessions[state.activeSessionId];
        }

        localStorage.setItem(STORAGE_SETTINGS, JSON.stringify({
            activeModelId: state.activeModelId,
            useCustomApi: state.useCustomApi,
            temperature: state.temperature,
            maxTokens: state.maxTokens,
            customApi: state.customApi,
            activeCharId: state.activeMode === 'assistant' ? ASSISTANT_CHAR_ID : state.activeCharId,
            activeMode: state.activeMode,
            activeStartEmpty: Boolean(state.activeStartEmpty),
            activeScenarioIdx: state.activeScenarioIdx,
            activeSessionConfig: normalizeSessionConfig(state.activeSessionConfig, state.activeMode, state.activeStartEmpty)
        }));
        localStorage.setItem(STORAGE_PERSONA, JSON.stringify(state.userPersona));
        localStorage.setItem(STORAGE_SESSIONS, JSON.stringify(state.sessions));
        if (state.activeSessionId && state.messages.length > 0) {
            localStorage.setItem(STORAGE_ACTIVE_SESSION, state.activeSessionId);
        } else {
            localStorage.removeItem(STORAGE_ACTIVE_SESSION);
        }
        quotaWarned = false;
    } catch (e) {
        console.warn('Failed saving local state:', e);
        if (e?.name === 'QuotaExceededError' && !quotaWarned) {
            quotaWarned = true;
            showToast('Device storage is full — delete old sessions to save chats.', 4000);
        }
    }
}

function saveLocalStateDebounced(delay = 220) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(saveLocalState, delay);
}

async function fetchConfig() {
    try {
        const res = await fetchWithTimeout(apiUrl('/api/config'), { cache: 'no-store' }, 10000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        state.models = data.models || [];

        // Auto-migrate stale/retired model IDs persisted in localStorage
        if (!state.useCustomApi && state.models.length > 0 && !state.models.some(m => m.id === state.activeModelId && m.hasKey)) {
            const def = state.models.find(m => m.default && m.hasKey) || state.models.find(m => m.hasKey) || state.models[0];
            state.activeModelId = def.id;
            saveLocalState();
        }

        const netCard = document.getElementById('network-info-card');
        const lanUrlsEl = document.getElementById('network-urls');
        if (data.deployed || isNativeApp()) {
            netCard?.classList.add('hidden');
        } else if (lanUrlsEl) {
            const ips = data.lanIps || [];
            const port = data.port || 3000;
            lanUrlsEl.textContent = ips.length
                ? ips.map(ip => `http://${ip}:${port}`).join('  •  ')
                : `http://localhost:${port}`;
        }

        renderModelsList();
        updateActiveModelPill();
    } catch (e) {
        console.error('Config fetch failed:', e);
        showToast('Could not reach server config');
    }
}

async function fetchCharacters() {
    try {
        const res = await fetchWithTimeout(apiUrl('/api/characters'), { cache: 'no-store' }, 10000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        state.characters = Array.isArray(data) ? data : [];

        if (state.activeSessionId && state.sessions[state.activeSessionId]) {
            const sess = state.sessions[state.activeSessionId];
            state.activeMode = sess.mode === 'assistant' || sess.charId === ASSISTANT_CHAR_ID ? 'assistant' : 'character';
            state.activeStartEmpty = Boolean(sess.startEmpty);
            state.activeCharId = state.activeMode === 'assistant' ? ASSISTANT_CHAR_ID : (sess.charId || state.activeCharId);
            state.activeScenarioIdx = typeof sess.scenarioIdx === 'number' ? sess.scenarioIdx : 0;
            state.activeSessionConfig = normalizeSessionConfig(sess.config, state.activeMode, state.activeStartEmpty);
            state.messages = sess.messages || [];
        }

        if (state.activeMode === 'assistant' || state.activeCharId === ASSISTANT_CHAR_ID) {
            state.activeMode = 'assistant';
            state.activeCharId = ASSISTANT_CHAR_ID;
            state.activeChar = null;
            state.activeStartEmpty = true;
            if (!state.activeSessionId) state.activeSessionId = genId('sess');
            updateCharacterUI();
            return;
        }

        if (state.characters.length === 0) {
            state.activeMode = 'assistant';
            state.activeCharId = ASSISTANT_CHAR_ID;
            state.activeChar = null;
            state.activeStartEmpty = true;
            state.activeSessionConfig = getDefaultSessionConfig('assistant', true);
            if (!state.activeSessionId) state.activeSessionId = genId('sess');
            updateCharacterUI();
            return;
        }

        state.activeChar = state.characters.find(c => c._id === state.activeCharId) || state.characters[0];
        state.activeCharId = state.activeChar._id;
        updateCharacterUI();

        if (!state.messages || state.messages.length === 0) {
            if (state.activeStartEmpty) {
                if (!state.activeSessionId) state.activeSessionId = genId('sess');
            } else {
                startNewSession(Math.max(0, state.activeScenarioIdx), false);
            }
        }
    } catch (e) {
        console.error('Characters fetch failed:', e);
        if (state.activeMode === 'assistant') {
            state.activeChar = null;
            if (!state.activeSessionId) state.activeSessionId = genId('sess');
            updateCharacterUI();
            return;
        }
        renderStartupError('Could not load characters. Check your connection.');
    }
}

function resolveAvatar(charObj) {
    if (!charObj) return DEFAULT_AVATAR;
    const raw = charObj._avatar || DEFAULT_AVATAR;
    if (raw === '/avatars/luna.png') return DEFAULT_AVATAR;
    return apiUrl(raw);
}

function updateCharacterUI() {
    const assistant = isAssistantMode();
    const cardAvatarEl = document.getElementById('card-char-avatar');
    const cardAssistIconEl = document.getElementById('card-assistant-icon');
    const delCharBtn = document.getElementById('btn-delete-char');
    const newBlankBtn = document.getElementById('btn-new-blank-chat');
    const newChatLabel = document.getElementById('btn-new-chat-label');
    const scenariosSection = document.getElementById('scenarios-section');
    const tagsEl = document.getElementById('card-char-tags');

    if (assistant) {
        headerAvatarEl.classList.add('hidden');
        headerAssistantIconEl?.classList.remove('hidden');
        headerCharNameEl.textContent = state.activeSessionConfig.title.trim() || 'Assistant';
        headerScenarioBadgeEl.textContent = 'Freeform';
        const styleLabels = {
            adaptive: 'Adaptive',
            roleplay: 'Roleplay',
            storyteller: 'Storyteller',
            chat: 'Helpful Chat'
        };
        const styleLabel = styleLabels[state.activeSessionConfig.stylePreset] || 'Adaptive';
        headerStatusTextEl.textContent = `${styleLabel} • No character card`;

        cardAvatarEl?.classList.add('hidden');
        cardAssistIconEl?.classList.remove('hidden');
        document.getElementById('card-char-name').textContent = 'Freeform AI Assistant';
        document.getElementById('card-char-tagline').textContent = 'No character loaded. Follows any story prompt, character, setting, or rules you give it.';
        tagsEl.innerHTML = ['No Character', styleLabel, state.activeSessionConfig.includePersona ? 'Persona On' : 'Persona Off']
            .map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');

        delCharBtn?.classList.add('hidden');
        newBlankBtn?.classList.add('hidden');
        if (newChatLabel) newChatLabel.textContent = 'New Assistant Chat';
        scenariosSection?.classList.add('hidden');
        if (chatInputEl) chatInputEl.placeholder = 'Message or story prompt...';
    } else {
        const d = state.activeChar.data || state.activeChar;
        const name = state.activeChar.name || d.name || 'Character';
        const avatar = resolveAvatar(state.activeChar);
        const tags = Array.isArray(d.tags) ? d.tags : (Array.isArray(state.activeChar.tags) ? state.activeChar.tags : []);
        const tagline = d.creator_notes || state.activeChar.creatorcomment || `${tags.slice(0, 3).join(' • ') || 'Roleplay Character'}`;

        headerAssistantIconEl?.classList.add('hidden');
        headerAvatarEl.classList.remove('hidden');
        headerAvatarEl.src = avatar;
        headerAvatarEl.onerror = () => { headerAvatarEl.src = DEFAULT_AVATAR; };
        headerCharNameEl.textContent = name;
        headerScenarioBadgeEl.textContent = state.activeStartEmpty
            ? 'Blank'
            : `Scenario ${Math.max(0, state.activeScenarioIdx) + 1}`;
        headerStatusTextEl.textContent = state.activeStartEmpty
            ? 'Blank start • Tap for prompt & chats'
            : `${tags[0] ? tags[0] : 'Online'} • Tap for chats & scenes`;

        cardAssistIconEl?.classList.add('hidden');
        cardAvatarEl?.classList.remove('hidden');
        cardAvatarEl.src = avatar;
        cardAvatarEl.onerror = () => { cardAvatarEl.src = DEFAULT_AVATAR; };
        document.getElementById('card-char-name').textContent = name;
        document.getElementById('card-char-tagline').textContent = tagline;

        if (delCharBtn) {
            const isBuiltin = state.activeChar._builtin || state.activeChar._id === 'luna';
            delCharBtn.classList.toggle('hidden', isBuiltin);
        }
        newBlankBtn?.classList.remove('hidden');
        if (newChatLabel) newChatLabel.textContent = 'New w/ Intro';
        scenariosSection?.classList.remove('hidden');
        if (chatInputEl) chatInputEl.placeholder = `Message ${name} or *action*...`;

        tagsEl.innerHTML = tags.slice(0, 5).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
    }

    syncSessionSettingsUI();
    renderCharactersStrip();
    if (!assistant) renderScenariosList();
    renderSessionsList();
}

function syncSessionSettingsUI() {
    const assistant = isAssistantMode();
    const cfg = normalizeSessionConfig(state.activeSessionConfig, state.activeMode, state.activeStartEmpty);
    const titleInput = document.getElementById('session-title-input');
    const styleGroup = document.getElementById('session-style-group');
    const styleSelect = document.getElementById('session-style-select');
    const sysInput = document.getElementById('session-system-prompt');
    const personaCheck = document.getElementById('session-include-persona');
    const scenarioRow = document.getElementById('session-card-scenario-row');
    const scenarioCheck = document.getElementById('session-include-card-scenario');
    const hintPill = document.getElementById('session-settings-hint');

    if (titleInput && document.activeElement !== titleInput) titleInput.value = cfg.title;
    if (styleGroup) styleGroup.classList.toggle('hidden', !assistant);
    if (styleSelect) styleSelect.value = cfg.stylePreset;
    if (sysInput && document.activeElement !== sysInput) {
        sysInput.value = cfg.systemPrompt;
        sysInput.placeholder = assistant
            ? 'Optional: set the world, tone, POV, character(s), or rules — or just explain in your first message...'
            : 'Optional: override setting, tone, rules, or scene notes for this chat...';
    }
    if (personaCheck) personaCheck.checked = cfg.includePersona;
    if (scenarioRow) scenarioRow.classList.toggle('hidden', assistant);
    if (scenarioCheck) scenarioCheck.checked = cfg.includeCardScenario;
    if (hintPill) {
        if (cfg.systemPrompt.trim()) hintPill.textContent = 'Prompt Set';
        else if (assistant) hintPill.textContent = cfg.stylePreset;
        else if (state.activeStartEmpty && !cfg.includeCardScenario) hintPill.textContent = 'No Scenario';
        else hintPill.textContent = 'Default';
    }
}

// 2. Character & Scenario Handlers
function getScenarios() {
    if (!state.activeChar || isAssistantMode()) return [];
    const d = state.activeChar.data || state.activeChar;
    const firstMes = state.activeChar.first_mes || d.first_mes || '';
    const altGreetings = state.activeChar.alternate_greetings || d.alternate_greetings || [];
    const isLuna = (state.activeChar._id === 'luna');

    const lunaMeta = [
        { title: 'Scenario 1: Rainy Evening Reunion', badge: 'Sofa Anxiety Spiral' },
        { title: 'Scenario 2: 2:40 AM Nightmare', badge: 'Night Terror & Touch' },
        { title: 'Scenario 3: Homecoming Ambush', badge: 'Doorway Tackling' },
        { title: 'Scenario 4: Lazy Sunday Cuddle', badge: 'Morning Bed Romance' }
    ];

    const list = [{
        title: isLuna ? lunaMeta[0].title : 'Scenario 1: Opening Greeting',
        badge: isLuna ? lunaMeta[0].badge : 'Primary',
        preview: firstMes.replace(/\s+/g, ' ').slice(0, 120),
        content: firstMes
    }];

    altGreetings.forEach((greeting, i) => {
        const meta = isLuna && lunaMeta[i + 1] ? lunaMeta[i + 1] : null;
        list.push({
            title: meta ? meta.title : `Scenario ${i + 2}: Alternate Hook`,
            badge: meta ? meta.badge : `Alt ${i + 1}`,
            preview: String(greeting || '').replace(/\s+/g, ' ').slice(0, 120),
            content: greeting
        });
    });

    return list;
}

function startAssistantSession(closeDrawersAfter = true, focusInputAfter = true) {
    abortActiveStream();
    state.activeMode = 'assistant';
    state.activeChar = null;
    state.activeCharId = ASSISTANT_CHAR_ID;
    state.activeStartEmpty = true;
    state.activeScenarioIdx = -1;
    state.activeSessionConfig = getDefaultSessionConfig('assistant', true);
    state.activeSessionId = genId('sess');
    state.messages = [];

    saveLocalState();
    updateCharacterUI();
    renderChat(true);
    if (closeDrawersAfter) closeAllOverlays();
    if (focusInputAfter) setTimeout(() => chatInputEl?.focus(), 120);
}

function startEmptyCharacterSession(charObj = state.activeChar, includeCardScenario = false, closeDrawersAfter = true, focusInputAfter = true) {
    const target = charObj || state.characters[0];
    if (!target) {
        startAssistantSession(closeDrawersAfter, focusInputAfter);
        return;
    }
    abortActiveStream();
    state.activeMode = 'character';
    state.activeChar = target;
    state.activeCharId = target._id;
    state.activeStartEmpty = true;
    state.activeScenarioIdx = -1;
    state.activeSessionConfig = {
        ...getDefaultSessionConfig('character', true),
        includeCardScenario: Boolean(includeCardScenario)
    };
    state.activeSessionId = genId('sess');
    state.messages = [];

    saveLocalState();
    updateCharacterUI();
    renderChat(true);
    if (closeDrawersAfter) closeAllOverlays();
    if (focusInputAfter) setTimeout(() => chatInputEl?.focus(), 120);
}

function startNewSession(scenarioIdx = 0, closeDrawersAfter = true, charObj = null) {
    const target = charObj || state.activeChar || state.characters[0];
    if (!target) {
        startAssistantSession(closeDrawersAfter, true);
        return;
    }
    abortActiveStream();
    state.activeMode = 'character';
    state.activeChar = target;
    state.activeCharId = target._id;
    state.activeStartEmpty = false;
    state.activeSessionConfig = getDefaultSessionConfig('character', false);

    const scenarios = getScenarios();
    const selected = scenarios[scenarioIdx] || scenarios[0] || { content: 'Hello.' };
    state.activeScenarioIdx = scenarioIdx;

    const charName = target.name || 'Character';
    const greetingContent = String(selected.content || '')
        .replace(/\{\{user\}\}/gi, state.userPersona.name)
        .replace(/\{\{char\}\}/gi, charName);

    const newId = genId('sess');
    state.activeSessionId = newId;
    state.messages = [
        {
            id: genId('msg'),
            role: 'assistant',
            content: greetingContent,
            swipes: [greetingContent],
            swipeIndex: 0,
            timestamp: Date.now()
        }
    ];

    saveLocalState();
    updateCharacterUI();
    renderChat(true);
    if (closeDrawersAfter) closeAllOverlays();
}

function switchSession(sessionId) {
    const sess = state.sessions[sessionId];
    if (!sess) return;
    abortActiveStream();
    state.activeSessionId = sessionId;
    const isAssist = sess.mode === 'assistant' || sess.charId === ASSISTANT_CHAR_ID;
    if (isAssist) {
        state.activeMode = 'assistant';
        state.activeCharId = ASSISTANT_CHAR_ID;
        state.activeChar = null;
        state.activeStartEmpty = true;
        state.activeScenarioIdx = -1;
    } else {
        state.activeMode = 'character';
        state.activeCharId = sess.charId || state.characters[0]?._id || 'luna';
        state.activeChar = state.characters.find(c => c._id === state.activeCharId) || state.characters[0] || null;
        state.activeStartEmpty = Boolean(sess.startEmpty);
        state.activeScenarioIdx = typeof sess.scenarioIdx === 'number' ? sess.scenarioIdx : 0;
    }
    state.activeSessionConfig = normalizeSessionConfig(sess.config, state.activeMode, state.activeStartEmpty);
    state.messages = sess.messages || [];

    saveLocalState();
    updateCharacterUI();
    renderChat(true);
    closeAllOverlays();
}

// 3. Renderers
function renderCharactersStrip() {
    const strip = document.getElementById('characters-strip');
    if (!strip) return;
    strip.innerHTML = '';

    // Pinned Freeform Assistant chip
    const assistBtn = document.createElement('button');
    assistBtn.type = 'button';
    assistBtn.className = `char-chip ${isAssistantMode() ? 'active' : ''}`;
    assistBtn.innerHTML = `<span class="char-chip-icon">${ASSISTANT_ICON_SVG}</span><span>Assistant</span>`;
    assistBtn.addEventListener('click', () => {
        if (isAssistantMode()) return;
        const existingAssist = Object.values(state.sessions)
            .filter(s => (s.mode === 'assistant' || s.charId === ASSISTANT_CHAR_ID) && s.messages?.length > 0)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        if (existingAssist) {
            switchSession(existingAssist.id);
        } else {
            startAssistantSession(false, false);
        }
        showToast('Switched to Assistant');
    });
    strip.appendChild(assistBtn);

    state.characters.forEach(char => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `char-chip ${!isAssistantMode() && char._id === state.activeCharId ? 'active' : ''}`;
        const img = document.createElement('img');
        img.src = resolveAvatar(char);
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => { img.src = DEFAULT_AVATAR; };
        const span = document.createElement('span');
        span.textContent = char.name || char._id;
        btn.appendChild(img);
        btn.appendChild(span);

        btn.addEventListener('click', () => {
            if (!isAssistantMode() && char._id === state.activeCharId) return;
            abortActiveStream();
            state.activeMode = 'character';
            state.activeChar = char;
            state.activeCharId = char._id;

            const existing = Object.values(state.sessions)
                .filter(s => s.mode !== 'assistant' && s.charId === char._id && s.messages?.length > 0)
                .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];

            if (existing) {
                switchSession(existing.id);
            } else {
                startNewSession(0, false, char);
            }
            showToast(`Switched to ${char.name}`);
        });
        strip.appendChild(btn);
    });
}

function renderNewChatSheet() {
    const strip = document.getElementById('new-chat-chars-strip');
    const selectedLabel = document.getElementById('new-chat-selected-name');
    const introBtn = document.getElementById('btn-start-char-intro');
    const blankBtn = document.getElementById('btn-start-char-blank');
    if (!strip) return;
    strip.innerHTML = '';

    if (state.characters.length === 0) {
        if (selectedLabel) selectedLabel.textContent = 'No characters loaded';
        if (introBtn) introBtn.disabled = true;
        if (blankBtn) blankBtn.disabled = true;
        return;
    }

    if (introBtn) introBtn.disabled = false;
    if (blankBtn) blankBtn.disabled = false;

    if (!state.characters.some(c => c._id === state.newChatSelectedCharId)) {
        state.newChatSelectedCharId = (!isAssistantMode() && state.activeCharId)
            ? state.activeCharId
            : state.characters[0]._id;
    }

    const activePick = state.characters.find(c => c._id === state.newChatSelectedCharId) || state.characters[0];
    if (selectedLabel) selectedLabel.textContent = activePick?.name || '';

    state.characters.forEach(char => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `char-chip ${char._id === state.newChatSelectedCharId ? 'active' : ''}`;
        const img = document.createElement('img');
        img.src = resolveAvatar(char);
        img.alt = '';
        img.loading = 'lazy';
        img.onerror = () => { img.src = DEFAULT_AVATAR; };
        const span = document.createElement('span');
        span.textContent = char.name || char._id;
        btn.appendChild(img);
        btn.appendChild(span);

        btn.addEventListener('click', () => {
            state.newChatSelectedCharId = char._id;
            renderNewChatSheet();
        });
        strip.appendChild(btn);
    });
}

function renderModelsList() {
    const listEl = document.getElementById('models-list');
    listEl.innerHTML = '';

    state.models.forEach(model => {
        const isActive = !state.useCustomApi && model.id === state.activeModelId;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `model-option ${isActive ? 'active' : ''} ${model.hasKey ? '' : 'disabled'}`;
        item.innerHTML = `
            <div class="model-option-left">
                <div class="model-title-row">
                    <span class="model-title">${escapeHtml(model.name)}</span>
                    <span class="model-badge">${escapeHtml(model.badge)}</span>
                </div>
                <span class="model-desc">${escapeHtml(model.description)}</span>
            </div>
            ${isActive ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
        `;
        item.addEventListener('click', () => {
            if (!model.hasKey) {
                showToast(`Missing API key for ${model.provider}`);
                return;
            }
            state.useCustomApi = false;
            state.activeModelId = model.id;
            updateActiveModelPill();
            renderModelsList();
            saveLocalState();
            closeAllOverlays();
            showToast(`Model: ${model.name}`);
        });
        listEl.appendChild(item);
    });
}

function updateActiveModelPill() {
    activeModelDotEl.className = 'pill-dot';
    if (state.useCustomApi && state.customApi.url) {
        activeModelNameEl.textContent = state.customApi.model || 'Custom API';
        activeModelDotEl.classList.add('custom');
        return;
    }

    const active = state.models.find(m => m.id === state.activeModelId);
    if (active) {
        activeModelNameEl.textContent = active.name;
        if (active.badge?.includes('Flagship') || active.badge?.includes('New')) {
            activeModelDotEl.classList.add('frontier');
        }
    } else {
        activeModelNameEl.textContent = state.activeModelId || 'Model';
    }
}

function renderScenariosList() {
    const listEl = document.getElementById('scenarios-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    // Blank Start card always listed first
    const blankItem = document.createElement('button');
    blankItem.type = 'button';
    blankItem.className = `scenario-option ${state.activeStartEmpty && !isAssistantMode() ? 'active' : ''}`;
    blankItem.innerHTML = `
        <div class="scenario-header-row">
            <span class="scenario-title">Blank Start (No Intro)</span>
            <span class="tag">Empty</span>
        </div>
        <span class="scenario-preview">Skip the opening greeting and send the first message yourself.</span>
    `;
    blankItem.addEventListener('click', () => {
        startEmptyCharacterSession(state.activeChar, false, true, true);
        showToast(`Blank chat with ${getActiveDisplayName()}`);
    });
    listEl.appendChild(blankItem);

    const scenarios = getScenarios();
    scenarios.forEach((sc, idx) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `scenario-option ${!state.activeStartEmpty && idx === state.activeScenarioIdx ? 'active' : ''}`;
        item.innerHTML = `
            <div class="scenario-header-row">
                <span class="scenario-title">${escapeHtml(sc.title)}</span>
                <span class="tag">${escapeHtml(sc.badge)}</span>
            </div>
            <span class="scenario-preview">${escapeHtml(sc.preview)}</span>
        `;
        item.addEventListener('click', () => {
            showConfirm(
                'Start New Scenario?',
                `Begin "${sc.title}" in a fresh session? Your current chat stays saved in Saved Sessions below.`,
                () => startNewSession(idx, true),
                'Start Scenario'
            );
        });
        listEl.appendChild(item);
    });
}

function renderSessionsList() {
    const listEl = document.getElementById('sessions-list');
    const searchEl = document.getElementById('input-search-sessions');
    const countEl = document.getElementById('sessions-count');
    if (!listEl) return;
    listEl.innerHTML = '';

    const allSessions = Object.values(state.sessions)
        .filter(s => s.messages && s.messages.length > 0)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (searchEl) {
        searchEl.classList.toggle('hidden', allSessions.length < 4 && !state.sessionSearchQuery);
    }

    const q = state.sessionSearchQuery.trim().toLowerCase();
    const sessions = q
        ? allSessions.filter(s => {
            const isAssist = s.mode === 'assistant' || s.charId === ASSISTANT_CHAR_ID;
            const title = getSessionDisplayTitle(s).toLowerCase();
            const sys = String(s.config?.systemPrompt || '').toLowerCase();
            if (title.includes(q) || sys.includes(q)) return true;
            if (isAssist && 'assistant freeform'.includes(q)) return true;
            if (s.startEmpty && 'blank empty'.includes(q)) return true;
            const charObj = state.characters.find(c => c._id === s.charId);
            const charName = (charObj?.name || s.charId || '').toLowerCase();
            if (charName.includes(q)) return true;
            return s.messages.some(m => (m.content || '').toLowerCase().includes(q));
        })
        : allSessions;

    if (countEl) {
        countEl.textContent = allSessions.length ? `${sessions.length}/${allSessions.length}` : '';
    }

    if (sessions.length === 0) {
        listEl.innerHTML = `<p class="section-desc">${q ? 'No matching chats found.' : 'No saved sessions yet.'}</p>`;
        return;
    }

    sessions.forEach(sess => {
        const isAssist = sess.mode === 'assistant' || sess.charId === ASSISTANT_CHAR_ID;
        const displayTitle = getSessionDisplayTitle(sess);
        const modeTag = isAssist
            ? 'Assistant'
            : (sess.startEmpty ? 'Blank' : `S${Math.max(0, sess.scenarioIdx || 0) + 1}`);
        const lastValid = [...sess.messages].reverse().find(m => !m.isError) || sess.messages[sess.messages.length - 1];
        const preview = (lastValid?.content || '').replace(/\s+/g, ' ').slice(0, 62);
        const dateStr = sess.updatedAt
            ? new Date(sess.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })
            : '';

        const row = document.createElement('div');
        row.className = `session-item ${sess.id === state.activeSessionId ? 'active' : ''}`;

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'session-main';
        mainBtn.innerHTML = `
            <span class="session-title">${escapeHtml(displayTitle)} • ${escapeHtml(modeTag)} · ${sess.messages.length} msgs ${dateStr ? `· ${escapeHtml(dateStr)}` : ''}</span>
            <span class="session-meta">${escapeHtml(preview || 'Empty chat')}</span>
        `;
        mainBtn.addEventListener('click', () => switchSession(sess.id));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'session-del-btn';
        delBtn.title = 'Delete session';
        delBtn.setAttribute('aria-label', 'Delete saved session');
        delBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            showConfirm('Delete Saved Chat?', 'Remove this saved conversation from device storage?', () => {
                delete state.sessions[sess.id];
                if (state.activeSessionId === sess.id) {
                    const remaining = Object.keys(state.sessions);
                    if (remaining.length > 0) {
                        switchSession(remaining[0]);
                    } else if (isAssistantMode()) {
                        startAssistantSession(false, false);
                    } else {
                        startNewSession(0, false);
                    }
                } else {
                    saveLocalState();
                    renderSessionsList();
                }
                showToast('Session deleted');
            }, 'Delete');
        });

        row.appendChild(mainBtn);
        row.appendChild(delBtn);
        listEl.appendChild(row);
    });
}

function formatMessageContent(rawText) {
    if (!rawText) return '';
    const escaped = escapeHtml(rawText);
    const codeBlocks = [];

    // Protect fenced code blocks before inline markdown parsing
    const withPlaceholders = escaped.replace(/```[^\n`]*\n([\s\S]*?)```/g, (_, code) => {
        const idx = codeBlocks.length;
        codeBlocks.push(`<pre class="msg-code-block"><code>${code.replace(/\n$/, '')}</code></pre>`);
        return `\n\n@@CODE_BLOCK_${idx}@@\n\n`;
    });

    const formatInline = (str) => {
        const inlineCodes = [];
        const safe = str.replace(/`([^`\n]+)`/g, (_, code) => {
            const idx = inlineCodes.length;
            inlineCodes.push(`<code class="msg-inline-code">${code}</code>`);
            return `@@INLINE_CODE_${idx}@@`;
        });
        return safe
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
            .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
            .replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<span class="action-text">*$1*</span>')
            .replace(/&quot;((?:(?!&quot;).)+?)&quot;/g, '<span class="dialogue-text">&quot;$1&quot;</span>')
            .replace(/@@INLINE_CODE_(\d+)@@/g, (_, i) => inlineCodes[Number(i)] || '');
    };

    const blocks = withPlaceholders.split(/\n{2,}/).filter(b => b.trim());
    return blocks.map(block => {
        const trimmed = block.trim();
        const codeMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
        if (codeMatch) {
            return codeBlocks[Number(codeMatch[1])] || '';
        }
        if (/^(?:---|\*\*\*)$/.test(trimmed)) {
            return '<hr class="msg-rule">';
        }

        const lines = trimmed.split('\n');
        if (lines.length === 1) {
            const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
            if (headingMatch) {
                const level = headingMatch[1].length;
                return `<div class="msg-heading msg-h${level}">${formatInline(headingMatch[2])}</div>`;
            }
        }
        if (lines.every(l => l.startsWith('&gt;'))) {
            const inner = lines.map(l => formatInline(l.replace(/^&gt;\s?/, ''))).join('<br>');
            return `<blockquote class="msg-quote">${inner}</blockquote>`;
        }
        if (lines.every(l => /^[-*]\s+/.test(l))) {
            const items = lines.map(l => `<li>${formatInline(l.replace(/^[-*]\s+/, ''))}</li>`).join('');
            return `<ul class="msg-list">${items}</ul>`;
        }
        if (lines.every(l => /^\d+\.\s+/.test(l))) {
            const items = lines.map(l => `<li>${formatInline(l.replace(/^\d+\.\s+/, ''))}</li>`).join('');
            return `<ol class="msg-list">${items}</ol>`;
        }

        return `<p>${lines.map(formatInline).join('<br>')}</p>`;
    }).join('');
}

function renderEmptyChatState() {
    if (isAssistantMode()) {
        const styleLabels = {
            adaptive: 'Adaptive',
            roleplay: 'Roleplay',
            storyteller: 'Storyteller / GM',
            chat: 'Helpful Chat'
        };
        const styleText = styleLabels[state.activeSessionConfig.stylePreset] || 'Adaptive';
        const hasPrompt = Boolean(state.activeSessionConfig.systemPrompt.trim());
        const wrap = document.createElement('div');
        wrap.className = 'empty-state-wrap';
        wrap.innerHTML = `
            <div class="empty-state-card">
                <div class="empty-state-header">
                    <span class="empty-state-icon">${ASSISTANT_ICON_SVG}</span>
                    <div>
                        <div class="empty-state-title-row">
                            <span class="empty-state-title">Freeform Assistant</span>
                            <span class="tag">${escapeHtml(styleText)}</span>
                            ${hasPrompt ? '<span class="tag">Prompt Set</span>' : ''}
                        </div>
                    </div>
                </div>
                <p class="empty-state-sub">No character card attached. Drop in any story prompt, world, character, or rules and the assistant follows along seamlessly — or just chat normally.</p>
                <div class="empty-state-actions">
                    <button type="button" class="empty-chip-btn" id="btn-empty-session-settings">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                        ${hasPrompt ? 'Edit Story Prompt' : 'Add Story Prompt & Settings'}
                    </button>
                    <button type="button" class="empty-chip-btn" id="btn-empty-model-settings">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                        Model &amp; Params
                    </button>
                </div>
                <div class="empty-starters">
                    <span class="empty-starters-label">Optional composer templates</span>
                    <div class="empty-starters-row" id="empty-starters-row"></div>
                </div>
            </div>
        `;
        const startersRow = wrap.querySelector('#empty-starters-row');
        ASSISTANT_STARTERS.forEach(s => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'starter-chip';
            btn.textContent = s.label;
            btn.addEventListener('click', () => {
                chatInputEl.value = s.text;
                chatInputEl.style.height = 'auto';
                chatInputEl.style.height = Math.min(chatInputEl.scrollHeight, 132) + 'px';
                btnSendEl.disabled = false;
                chatInputEl.focus();
            });
            startersRow.appendChild(btn);
        });
        wrap.querySelector('#btn-empty-session-settings')?.addEventListener('click', () => openSessionSettingsInDrawer());
        wrap.querySelector('#btn-empty-model-settings')?.addEventListener('click', () => openOverlay('drawer-models'));
        chatMessagesEl.appendChild(wrap);
        return;
    }

    const name = getActiveDisplayName();
    const avatar = resolveAvatar(state.activeChar);
    const hasCardScenario = Boolean(state.activeSessionConfig.includeCardScenario);
    const wrap = document.createElement('div');
    wrap.className = 'empty-blank-state';
    wrap.innerHTML = `
        <div class="empty-blank-top">
            <img src="${escapeHtml(avatar)}" alt="${escapeHtml(name)}" class="empty-blank-avatar" width="34" height="34">
            <div class="empty-blank-meta">
                <span class="empty-blank-name">${escapeHtml(name)}</span>
                <span class="tag">Blank start</span>
            </div>
            <button type="button" class="empty-blank-link" id="btn-empty-char-settings">Settings</button>
        </div>
        <p class="empty-blank-desc">No intro message. Send your first message or action below to begin.${hasCardScenario ? ' Card scenario is enabled.' : ' Default card scenario is skipped.'}</p>
    `;
    const imgEl = wrap.querySelector('.empty-blank-avatar');
    if (imgEl) imgEl.onerror = () => { imgEl.src = DEFAULT_AVATAR; };
    wrap.querySelector('#btn-empty-char-settings')?.addEventListener('click', () => openSessionSettingsInDrawer());
    chatMessagesEl.appendChild(wrap);
}

function openSessionSettingsInDrawer() {
    renderSessionsList();
    syncSessionSettingsUI();
    const details = document.getElementById('session-settings-details');
    if (details) details.open = true;
    openOverlay('drawer-character');
    setTimeout(() => document.getElementById('session-system-prompt')?.focus(), 100);
}

function renderChat(forceScroll = false) {
    const shouldStick = forceScroll || isNearBottom(160);
    chatMessagesEl.innerHTML = '';

    if (state.messages.length === 0) {
        renderEmptyChatState();
        chatViewportEl.scrollTop = 0;
        btnScrollBottomEl.classList.add('hidden');
        return;
    }

    const canDeleteIndexZero = Boolean(state.activeStartEmpty || isAssistantMode());

    state.messages.forEach((msg, idx) => {
        const group = document.createElement('div');
        group.className = `msg-group ${msg.role === 'assistant' ? 'char' : 'user'}${msg.isError ? ' has-error' : ''}`;
        group.id = msg.id;

        const bubble = document.createElement('div');
        bubble.className = 'msg-bubble';
        if (msg.isError) {
            bubble.innerHTML = `
                <div class="msg-error-box">
                    <span class="msg-error-text">${escapeHtml(msg.content || 'Request failed.')}</span>
                    <button type="button" class="tool-btn btn-retry-error" data-msg-id="${escapeHtml(msg.id)}">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/></svg>
                        <span>Retry</span>
                    </button>
                </div>
            `;
        } else {
            bubble.innerHTML = formatMessageContent(msg.content);
        }
        group.appendChild(bubble);

        const toolbar = document.createElement('div');
        toolbar.className = 'msg-toolbar';
        const timeStr = formatTime(msg.timestamp);
        const timeHtml = timeStr ? `<span class="msg-time">${escapeHtml(timeStr)}</span>` : '';

        if (msg.role === 'assistant') {
            const isLastAssistant = idx === state.messages.length - 1;
            const swipes = Array.isArray(msg.swipes) ? msg.swipes : [msg.content];
            const swipeIdx = msg.swipeIndex || 0;

            let swipeHtml = '';
            if (!msg.isError && swipes.length > 1) {
                swipeHtml = `
                    <div class="swipe-controls">
                        <button type="button" class="swipe-btn btn-swipe-prev" data-msg-id="${escapeHtml(msg.id)}" ${swipeIdx <= 0 ? 'disabled' : ''} aria-label="Previous variation">&lsaquo;</button>
                        <span class="swipe-counter">${swipeIdx + 1}/${swipes.length}</span>
                        <button type="button" class="swipe-btn btn-swipe-next" data-msg-id="${escapeHtml(msg.id)}" ${swipeIdx >= swipes.length - 1 ? 'disabled' : ''} aria-label="Next variation">&rsaquo;</button>
                    </div>
                `;
            }

            if (msg.isError) {
                toolbar.innerHTML = `
                    <button type="button" class="tool-btn danger btn-delete" data-msg-id="${escapeHtml(msg.id)}" title="Dismiss error" aria-label="Dismiss error">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
                        <span>Remove</span>
                    </button>
                    ${timeHtml}
                `;
            } else {
                toolbar.innerHTML = `
                    ${swipeHtml}
                    ${isLastAssistant && idx > 0 ? `
                        <button type="button" class="tool-btn btn-regen" data-msg-id="${escapeHtml(msg.id)}" title="Regenerate response">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
                            <span>Regen</span>
                        </button>
                        <button type="button" class="tool-btn btn-continue" data-msg-id="${escapeHtml(msg.id)}" title="Continue response">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/></svg>
                            <span>Continue</span>
                        </button>
                    ` : ''}
                    <button type="button" class="tool-btn btn-illustrate" data-msg-id="${escapeHtml(msg.id)}" title="Illustrate scene">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                        <span>Scene</span>
                    </button>
                    <button type="button" class="tool-btn btn-edit" data-msg-id="${escapeHtml(msg.id)}" title="Edit message">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                        <span>Edit</span>
                    </button>
                    <button type="button" class="tool-btn btn-copy" data-msg-id="${escapeHtml(msg.id)}" title="Copy message">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                        <span>Copy</span>
                    </button>
                    ${idx > 0 || canDeleteIndexZero ? `
                        <button type="button" class="tool-btn danger btn-delete" data-msg-id="${escapeHtml(msg.id)}" title="Rewind / Delete" aria-label="Delete from this message">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
                        </button>
                    ` : ''}
                    ${timeHtml}
                `;
            }
        } else {
            toolbar.innerHTML = `
                ${timeHtml}
                <button type="button" class="tool-btn btn-edit" data-msg-id="${escapeHtml(msg.id)}" title="Edit message">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                    <span>Edit</span>
                </button>
                <button type="button" class="tool-btn btn-copy" data-msg-id="${escapeHtml(msg.id)}" title="Copy message">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                    <span>Copy</span>
                </button>
                <button type="button" class="tool-btn danger btn-delete" data-msg-id="${escapeHtml(msg.id)}" title="Delete from here" aria-label="Delete from this message">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
                </button>
            `;
        }

        group.appendChild(toolbar);

        if (msg.role === 'assistant' && msg.sceneVisuals?.images?.length > 0) {
            renderSceneVisualsCard(group, msg.sceneVisuals, msg.id);
        }

        chatMessagesEl.appendChild(group);
    });

    if (forceScroll && state.messages.length === 1) {
        if (scrollRafId) cancelAnimationFrame(scrollRafId);
        chatViewportEl.scrollTop = 0;
    } else if (shouldStick) {
        scrollToBottom(forceScroll);
    }
}

function renderSceneVisualsCard(msgGroupEl, sceneData, msgId) {
    const existing = msgGroupEl.querySelector('.scene-visuals-card');
    if (existing) existing.remove();

    const imgs = (sceneData.images || []).filter(Boolean);
    if (imgs.length === 0) return;

    const isSingle = imgs.length === 1;
    const safePrompt = escapeHtml(sceneData.prompt || '');

    const card = document.createElement('div');
    card.className = 'scene-visuals-card';

    const header = document.createElement('div');
    header.className = 'scene-visuals-header';
    header.innerHTML = `
        <span class="scene-badge">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            ${isSingle ? 'Scene Visual' : 'Scene Visuals'}
        </span>
        <button type="button" class="scene-prompt-btn" title="Edit prompt & regenerate">Prompt</button>
    `;
    header.querySelector('.scene-prompt-btn')?.addEventListener('click', () => {
        openScenePromptModal(msgId || msgGroupEl.id, sceneData.prompt || '');
    });
    card.appendChild(header);

    const grid = document.createElement('div');
    grid.className = `scene-images-grid${isSingle ? ' single' : ''}`;

    imgs.forEach((rawUrl, i) => {
        const resolved = apiUrl(rawUrl);
        const wrapper = document.createElement('button');
        wrapper.type = 'button';
        wrapper.className = 'scene-img-wrapper';
        wrapper.setAttribute('aria-label', `Open scene visual ${i + 1}`);

        const img = document.createElement('img');
        img.src = resolved;
        img.alt = isSingle ? 'Generated Scene' : `Scene Variation ${i + 1}`;
        img.className = 'scene-img';
        img.loading = 'lazy';
        img.onerror = () => {
            wrapper.classList.add('broken');
            img.remove();
            const msg = document.createElement('span');
            msg.className = 'scene-broken-label';
            msg.textContent = 'Image unavailable';
            wrapper.appendChild(msg);
        };
        wrapper.appendChild(img);

        if (!isSingle) {
            const tag = document.createElement('span');
            tag.className = 'variation-tag';
            tag.textContent = `Variation ${String.fromCharCode(65 + i)}`;
            wrapper.appendChild(tag);
        }

        wrapper.addEventListener('click', () => {
            if (!wrapper.classList.contains('broken')) {
                openLightbox(resolved, sceneData.prompt || '', null, rawUrl.includes('/api/scenes/file/'));
            }
        });
        grid.appendChild(wrapper);
    });

    card.appendChild(grid);

    if (safePrompt) {
        const caption = document.createElement('p');
        caption.className = 'scene-prompt-caption';
        caption.textContent = sceneData.prompt;
        card.appendChild(caption);
    }

    msgGroupEl.appendChild(card);
}

function setStreamingUI(active) {
    state.isStreaming = active;
    if (active) {
        btnSendEl.classList.add('streaming');
        btnSendEl.disabled = false;
        btnSendEl.title = 'Stop generating';
        btnSendEl.setAttribute('aria-label', 'Stop generating');
        iconSendEl.classList.add('hidden');
        iconStopEl.classList.remove('hidden');
    } else {
        btnSendEl.classList.remove('streaming');
        btnSendEl.disabled = !chatInputEl.value.trim();
        btnSendEl.title = 'Send message';
        btnSendEl.setAttribute('aria-label', 'Send message');
        iconSendEl.classList.remove('hidden');
        iconStopEl.classList.add('hidden');
    }
}

// 4. Send Message, Regenerate, Continue & Streaming
async function handleSendMessage() {
    if (state.isStreaming) {
        state.abortController?.abort();
        return;
    }

    const text = chatInputEl.value.trim();
    if (!text) return;

    chatInputEl.value = '';
    chatInputEl.style.height = 'auto';

    const userMsg = {
        id: genId('msg'),
        role: 'user',
        content: text,
        timestamp: Date.now()
    };
    state.messages.push(userMsg);

    const assistantMsg = {
        id: genId('msg'),
        role: 'assistant',
        content: '',
        swipes: [],
        swipeIndex: 0,
        timestamp: Date.now()
    };
    state.messages.push(assistantMsg);

    renderChat(true);
    await streamAssistantMessage(assistantMsg, { isSwipe: false });
}

async function handleRegenerate(msgId) {
    if (state.isStreaming) return;
    const msgIdx = state.messages.findIndex(m => m.id === msgId);
    if (msgIdx <= 0) return;

    const assistantMsg = state.messages[msgIdx];
    assistantMsg.isError = false;
    if (!Array.isArray(assistantMsg.swipes)) {
        assistantMsg.swipes = assistantMsg.content ? [assistantMsg.content] : [];
    }

    await streamAssistantMessage(assistantMsg, { isSwipe: true });
}

async function handleContinue(msgId) {
    if (state.isStreaming) return;
    const msgIdx = state.messages.findIndex(m => m.id === msgId);
    if (msgIdx < 0) return;

    const assistantMsg = state.messages[msgIdx];
    await streamAssistantMessage(assistantMsg, { isContinue: true });
}

function buildApiContext(upToIdx, isContinue = false) {
    const slice = state.messages
        .slice(0, upToIdx)
        .filter(m => !m.isError && String(m.content || '').trim())
        .map(m => ({ role: m.role, content: m.content }));

    if (isContinue && state.messages[upToIdx]) {
        slice.push({ role: 'assistant', content: state.messages[upToIdx].content });
        slice.push({
            role: 'user',
            content: '(Continue seamlessly from your last sentence, staying in character. Do not repeat what you already wrote.)'
        });
    }
    return slice;
}

async function streamAssistantMessage(assistantMsg, { isSwipe = false, isContinue = false } = {}) {
    const targetGroup = document.getElementById(assistantMsg.id);
    const bubble = targetGroup?.querySelector('.msg-bubble');
    const charName = getActiveDisplayName();
    const existingText = isContinue ? (assistantMsg.content || '') : '';
    const sessionIdAtStart = state.activeSessionId;

    if (bubble && !isContinue) {
        bubble.innerHTML = `<span class="typing-pulse">${escapeHtml(charName)} is typing <span class="typing-dots"><span></span><span></span><span></span></span></span>`;
    }
    if (isNearBottom(220)) scrollToBottom();

    const controller = new AbortController();
    state.abortController = controller;
    setStreamingUI(true);

    let accumulated = '';
    let sawReasoning = false;
    let finishReason = '';
    let lastRenderText = '';

    const scheduleBubblePaint = () => {
        if (streamRenderRafId || !bubble) return;
        streamRenderRafId = requestAnimationFrame(() => {
            streamRenderRafId = null;
            const display = isContinue ? `${existingText}${existingText && accumulated && !/^\s/.test(accumulated) ? ' ' : ''}${accumulated}` : accumulated;
            if (display && display !== lastRenderText) {
                const stick = isNearBottom(180);
                lastRenderText = display;
                bubble.innerHTML = formatMessageContent(display);
                if (stick) scrollToBottom(false);
            }
        });
    };

    const parseSseLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) return false;

        const jsonStr = trimmed.replace(/^data:\s*/, '');
        if (jsonStr === '[DONE]') return true;

        let parsed;
        try {
            parsed = JSON.parse(jsonStr);
        } catch {
            return false;
        }

        if (parsed.error) {
            throw new Error(parsed.error);
        }

        const choice = parsed.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;

        const deltaObj = choice?.delta;
        if (deltaObj?.reasoning_content || deltaObj?.reasoning) {
            sawReasoning = true;
            if (!accumulated && !isContinue && bubble && !bubble.dataset.thinkingShown) {
                bubble.dataset.thinkingShown = '1';
                bubble.innerHTML = `<span class="typing-pulse">${escapeHtml(charName)} is thinking <span class="typing-dots"><span></span><span></span><span></span></span></span>`;
            }
        }

        const delta = deltaObj?.content || '';
        if (delta) {
            accumulated += delta;
            scheduleBubblePaint();
        }
        return false;
    };

    try {
        const msgIdx = state.messages.findIndex(m => m.id === assistantMsg.id);
        if (msgIdx === -1) return;
        const contextMessages = buildApiContext(msgIdx, isContinue);

        const assistant = isAssistantMode();
        const payload = {
            modelId: state.activeModelId,
            useCustomApi: state.useCustomApi,
            customUrl: state.useCustomApi ? state.customApi.url : '',
            customKey: state.useCustomApi ? state.customApi.key : '',
            messages: contextMessages,
            mode: assistant ? 'assistant' : 'character',
            character: assistant ? null : state.activeChar,
            userPersona: state.userPersona,
            systemPrompt: state.activeSessionConfig.systemPrompt,
            stylePreset: state.activeSessionConfig.stylePreset,
            includePersona: state.activeSessionConfig.includePersona,
            includeCardScenario: state.activeSessionConfig.includeCardScenario,
            temperature: state.temperature,
            maxTokens: state.maxTokens,
            stream: true
        };

        const response = await fetch(apiUrl('/api/chat'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }

        if (!response.body) {
            throw new Error('Streaming response unavailable.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let doneStream = false;

        while (!doneStream) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                if (parseSseLine(line)) {
                    doneStream = true;
                    break;
                }
            }
        }

        // Flush any trailing SSE line missing a final newline
        if (!doneStream && buffer.trim()) {
            parseSseLine(buffer);
        }

        if (state.activeSessionId !== sessionIdAtStart) return;

        if (!accumulated.trim()) {
            if (sawReasoning && finishReason === 'length') {
                throw new Error('Model hit its token limit while thinking. Increase Max Response Tokens or switch to Qwen 4 35B.');
            }
            throw new Error('Model returned an empty response. Try another model or regenerate.');
        }

        const finalText = isContinue
            ? `${existingText}${existingText && !/^\s/.test(accumulated) ? ' ' : ''}${accumulated.trimStart()}`
            : accumulated;

        assistantMsg.isError = false;
        assistantMsg.content = finalText;
        assistantMsg.timestamp = Date.now();
        if (!Array.isArray(assistantMsg.swipes)) assistantMsg.swipes = [];
        if (isContinue && assistantMsg.swipes.length > 0) {
            assistantMsg.swipes[assistantMsg.swipeIndex || 0] = finalText;
        } else {
            assistantMsg.swipes.push(finalText);
            assistantMsg.swipeIndex = assistantMsg.swipes.length - 1;
        }

        saveLocalState();
        renderChat();
    } catch (err) {
        if (state.activeSessionId !== sessionIdAtStart) return;
        if (err.name === 'AbortError') {
            if (accumulated.trim()) {
                const finalText = isContinue
                    ? `${existingText}${existingText && !/^\s/.test(accumulated) ? ' ' : ''}${accumulated.trimStart()}`
                    : accumulated;
                assistantMsg.content = finalText;
                assistantMsg.isError = false;
                if (!Array.isArray(assistantMsg.swipes)) assistantMsg.swipes = [];
                if (isContinue && assistantMsg.swipes.length > 0) {
                    assistantMsg.swipes[assistantMsg.swipeIndex || 0] = finalText;
                } else {
                    assistantMsg.swipes.push(finalText);
                    assistantMsg.swipeIndex = assistantMsg.swipes.length - 1;
                }
                showToast('Generation stopped');
            } else if (!isSwipe && !isContinue) {
                state.messages = state.messages.filter(m => m.id !== assistantMsg.id);
                showToast('Cancelled');
            }
            saveLocalState();
            renderChat();
        } else {
            console.error('Chat generation error:', err);
            if (!isSwipe && !isContinue) {
                assistantMsg.isError = true;
                assistantMsg.content = err.message;
            }
            showToast(err.message, 3600);
            saveLocalState();
            renderChat();
        }
    } finally {
        if (state.abortController === controller) {
            state.abortController = null;
        }
        if (streamRenderRafId) {
            cancelAnimationFrame(streamRenderRafId);
            streamRenderRafId = null;
        }
        setStreamingUI(false);
    }
}

// 5. Smart Scene Image Generator
function openScenePromptModal(msgId, initialPrompt = '') {
    state.scenePromptMsgId = msgId;
    const ta = document.getElementById('scene-prompt-textarea');
    ta.value = initialPrompt || '';
    openOverlay('modal-scene-prompt');
    setTimeout(() => ta.focus(), 80);
}

async function triggerSceneGeneration(msgId, customPrompt = '') {
    if (state.sceneGeneratingIds.has(msgId)) {
        showToast('Already synthesizing a visual for this message...');
        return;
    }

    const targetGroup = document.getElementById(msgId);
    if (!targetGroup) return;

    state.sceneGeneratingIds.add(msgId);
    const existingCard = targetGroup.querySelector('.scene-visuals-card');
    if (existingCard) existingCard.remove();

    const skeletonCard = document.createElement('div');
    skeletonCard.className = 'scene-visuals-card';
    skeletonCard.innerHTML = `
        <div class="scene-visuals-header">
            <span class="scene-badge">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                Synthesizing Scene Visual...
            </span>
        </div>
        <div class="scene-images-grid single">
            <div class="skeleton-box">Crafting scene illustration...</div>
        </div>
    `;
    targetGroup.appendChild(skeletonCard);
    if (isNearBottom(260)) scrollToBottom();

    try {
        const msgIndex = state.messages.findIndex(m => m.id === msgId);
        const contextSlice = msgIndex >= 0
            ? state.messages.slice(Math.max(0, msgIndex - 3), msgIndex + 1).filter(m => !m.isError).map(m => ({ role: m.role, content: m.content }))
            : state.messages.slice(-4).filter(m => !m.isError).map(m => ({ role: m.role, content: m.content }));

        const res = await fetch(apiUrl('/api/generate-scene'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                character: isAssistantMode() ? null : state.activeChar,
                userPersona: state.activeSessionConfig.includePersona ? state.userPersona : null,
                messages: contextSlice,
                customPrompt: customPrompt.trim() || undefined
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.images || data.images.length === 0) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        const sceneVisuals = {
            prompt: data.prompt,
            images: data.images,
            timestamp: data.timestamp
        };

        const msg = state.messages.find(m => m.id === msgId);
        if (msg) {
            msg.sceneVisuals = sceneVisuals;
            saveLocalState();
        }

        const latestGroup = document.getElementById(msgId);
        if (latestGroup) {
            renderSceneVisualsCard(latestGroup, sceneVisuals, msgId);
            if (isNearBottom(320)) scrollToBottom();
        }
    } catch (err) {
        console.error('Scene generation error:', err);
        skeletonCard.innerHTML = `
            <div class="scene-error-row">
                <span class="scene-error-text">${escapeHtml(err.message)}</span>
                <button type="button" class="scene-prompt-btn btn-retry-scene">Retry</button>
            </div>
        `;
        skeletonCard.querySelector('.btn-retry-scene')?.addEventListener('click', () => {
            triggerSceneGeneration(msgId, customPrompt);
        });
    } finally {
        state.sceneGeneratingIds.delete(msgId);
    }
}

// 6. Gallery & Lightbox
async function loadAndRenderGallery() {
    const gridEl = document.getElementById('gallery-grid');
    gridEl.innerHTML = '<p class="empty-gallery-text">Loading saved visuals...</p>';

    try {
        const res = await fetch(apiUrl('/api/scenes'), { cache: 'no-store' });
        state.diskScenes = res.ok ? await res.json() : [];
    } catch {
        state.diskScenes = [];
    }

    const promptByUrl = new Map();
    Object.values(state.sessions).forEach(sess => {
        (sess.messages || []).forEach(m => {
            if (m.sceneVisuals?.images) {
                m.sceneVisuals.images.forEach(u => promptByUrl.set(u, m.sceneVisuals.prompt || ''));
            }
        });
    });

    const items = [];
    const seen = new Set();

    state.diskScenes.forEach(s => {
        const fullUrl = apiUrl(s.url);
        seen.add(s.url);
        seen.add(fullUrl);
        items.push({
            url: fullUrl,
            filename: s.filename,
            deletable: s.deletable !== false && !s.url.startsWith('/generated_scenes/'),
            prompt: promptByUrl.get(s.url) || promptByUrl.get(fullUrl) || 'Generated Scene Visual'
        });
    });

    promptByUrl.forEach((prompt, url) => {
        const fullUrl = apiUrl(url);
        if (!seen.has(url) && !seen.has(fullUrl)) {
            items.push({ url: fullUrl, filename: null, deletable: false, prompt });
        }
    });

    if (items.length === 0) {
        gridEl.innerHTML = '<p class="empty-gallery-text">No scenes illustrated yet. Tap the camera icon on any message to illustrate the moment.</p>';
        return;
    }

    gridEl.innerHTML = '';
    items.forEach(item => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gallery-item';
        btn.setAttribute('aria-label', 'View scene visual');
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = 'Scene Visual';
        img.loading = 'lazy';
        img.onerror = () => btn.remove();
        btn.appendChild(img);
        btn.addEventListener('click', () => {
            openLightbox(item.url, item.prompt, item.filename, item.deletable);
        });
        gridEl.appendChild(btn);
    });
}

function openLightbox(imgSrc, promptText, filename = null, deletable = false) {
    const resolvedSrc = apiUrl(imgSrc);
    lightboxImgEl.src = resolvedSrc;
    lightboxPromptEl.textContent = promptText || 'Scene Visual';
    lightboxDownloadEl.href = resolvedSrc;

    const detectedName = filename || (imgSrc.includes('/api/scenes/file/') ? decodeURIComponent(imgSrc.split('/').pop()) : null);
    state.lightboxFilename = detectedName;
    state.lightboxDeletable = Boolean(deletable && detectedName);
    lightboxDeleteEl.classList.toggle('hidden', !state.lightboxDeletable);

    openOverlay('lightbox-modal');
}

function purgeSceneFromSessions(filename) {
    let changed = false;
    const matchSuffix = `/${filename}`;
    const encSuffix = `/${encodeURIComponent(filename)}`;
    Object.values(state.sessions).forEach(sess => {
        (sess.messages || []).forEach(m => {
            if (m.sceneVisuals?.images) {
                const next = m.sceneVisuals.images.filter(u => !u.endsWith(matchSuffix) && !u.endsWith(encSuffix));
                if (next.length !== m.sceneVisuals.images.length) {
                    m.sceneVisuals.images = next;
                    if (next.length === 0) delete m.sceneVisuals;
                    changed = true;
                }
            }
        });
    });
    if (changed) {
        saveLocalState();
        renderChat();
    }
}

// 7. Overlays & Clean History Back Stack (LIFO)
const OVERLAY_IDS = [
    'modal-confirm',
    'lightbox-modal',
    'modal-scene-prompt',
    'modal-edit',
    'drawer-new-chat',
    'drawer-models',
    'drawer-character',
    'drawer-persona',
    'drawer-gallery'
];

function openOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;

    const replacingDrawer = id.startsWith('drawer-') && overlayStack.some(x => x.startsWith('drawer-'));
    if (id.startsWith('drawer-')) {
        OVERLAY_IDS.filter(x => x.startsWith('drawer-') && x !== id).forEach(d => {
            document.getElementById(d)?.classList.add('hidden');
            overlayStack = overlayStack.filter(x => x !== d);
        });
    }

    if (!overlayStack.includes(id)) {
        lastFocusedBeforeOverlay.set(id, document.activeElement);
        overlayStack.push(id);
        try {
            if (replacingDrawer) {
                history.replaceState({ overlay: id, depth: overlayStack.length }, '');
            } else {
                history.pushState({ overlay: id, depth: overlayStack.length }, '');
            }
        } catch {}
    }

    el.classList.remove('hidden');
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
}

function closeOverlay(id, fromPopstate = false) {
    const el = document.getElementById(id);
    if (!el || el.classList.contains('hidden')) return;

    el.classList.add('hidden');
    const wasInStack = overlayStack.includes(id);
    overlayStack = overlayStack.filter(x => x !== id);

    const prevFocus = lastFocusedBeforeOverlay.get(id);
    lastFocusedBeforeOverlay.delete(id);
    if (prevFocus && typeof prevFocus.focus === 'function' && document.body.contains(prevFocus)) {
        prevFocus.focus({ preventScroll: true });
    }

    if (!fromPopstate && wasInStack && history.state?.overlay === id && !isClosingViaPopstate) {
        try {
            isClosingViaPopstate = true;
            history.back();
            setTimeout(() => { isClosingViaPopstate = false; }, 60);
        } catch {
            isClosingViaPopstate = false;
        }
    }
}

function closeAllOverlays() {
    const count = overlayStack.length;
    if (count === 0) {
        OVERLAY_IDS.forEach(id => document.getElementById(id)?.classList.add('hidden'));
        return;
    }
    const lastId = overlayStack[overlayStack.length - 1];
    const restoreFocus = lastFocusedBeforeOverlay.get(overlayStack[0]);
    overlayStack = [];
    lastFocusedBeforeOverlay.clear();
    OVERLAY_IDS.forEach(id => document.getElementById(id)?.classList.add('hidden'));
    if (restoreFocus && typeof restoreFocus.focus === 'function' && document.body.contains(restoreFocus)) {
        restoreFocus.focus({ preventScroll: true });
    }
    if (history.state?.overlay && count > 0) {
        try {
            isClosingViaPopstate = true;
            history.go(-count);
            setTimeout(() => { isClosingViaPopstate = false; }, 80);
        } catch {
            isClosingViaPopstate = false;
        }
    }
    void lastId;
}

// 8. Event Listeners & Wire-ups
function setupEventListeners() {
    btnSendEl.addEventListener('click', handleSendMessage);

    const hasFinePointer = () => window.matchMedia && window.matchMedia('(pointer: fine)').matches;
    chatInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && hasFinePointer()) {
            e.preventDefault();
            handleSendMessage();
        }
    });

    chatInputEl.addEventListener('input', () => {
        if (!state.isStreaming) {
            btnSendEl.disabled = !chatInputEl.value.trim();
        }
    });

    btnQuickIllustrateEl.addEventListener('click', () => {
        const lastAssistantMsg = [...state.messages].reverse().find(m => m.role === 'assistant' && !m.isError);
        if (lastAssistantMsg) {
            triggerSceneGeneration(lastAssistantMsg.id);
        } else {
            showToast('Start chatting first to illustrate a scene');
        }
    });

    // Message Toolbar Delegation
    chatMessagesEl.addEventListener('click', async (e) => {
        const retryBtn = e.target.closest('.btn-retry-error');
        if (retryBtn) {
            const msg = state.messages.find(m => m.id === retryBtn.getAttribute('data-msg-id'));
            if (msg && !state.isStreaming) {
                msg.isError = false;
                msg.content = '';
                renderChat();
                await streamAssistantMessage(msg, { isSwipe: false });
            }
            return;
        }

        const regenBtn = e.target.closest('.btn-regen');
        if (regenBtn) {
            handleRegenerate(regenBtn.getAttribute('data-msg-id'));
            return;
        }

        const continueBtn = e.target.closest('.btn-continue');
        if (continueBtn) {
            handleContinue(continueBtn.getAttribute('data-msg-id'));
            return;
        }

        const prevSwipe = e.target.closest('.btn-swipe-prev');
        if (prevSwipe) {
            const msg = state.messages.find(m => m.id === prevSwipe.getAttribute('data-msg-id'));
            if (msg && msg.swipeIndex > 0) {
                msg.swipeIndex -= 1;
                msg.content = msg.swipes[msg.swipeIndex];
                saveLocalState();
                renderChat();
            }
            return;
        }

        const nextSwipe = e.target.closest('.btn-swipe-next');
        if (nextSwipe) {
            const msg = state.messages.find(m => m.id === nextSwipe.getAttribute('data-msg-id'));
            if (msg && msg.swipeIndex < msg.swipes.length - 1) {
                msg.swipeIndex += 1;
                msg.content = msg.swipes[msg.swipeIndex];
                saveLocalState();
                renderChat();
            }
            return;
        }

        const illustrateBtn = e.target.closest('.btn-illustrate');
        if (illustrateBtn) {
            triggerSceneGeneration(illustrateBtn.getAttribute('data-msg-id'));
            return;
        }

        const editBtn = e.target.closest('.btn-edit');
        if (editBtn) {
            const msg = state.messages.find(m => m.id === editBtn.getAttribute('data-msg-id'));
            if (msg) {
                state.editingMsgId = msg.id;
                document.getElementById('edit-message-textarea').value = msg.content;
                const regenEditBtn = document.getElementById('btn-save-edit-regen');
                regenEditBtn.classList.toggle('hidden', msg.role !== 'user');
                openOverlay('modal-edit');
                setTimeout(() => document.getElementById('edit-message-textarea')?.focus(), 80);
            }
            return;
        }

        const copyBtn = e.target.closest('.btn-copy');
        if (copyBtn) {
            const msg = state.messages.find(m => m.id === copyBtn.getAttribute('data-msg-id'));
            if (msg) {
                const ok = await copyText(msg.content);
                if (ok) {
                    copyBtn.classList.add('active');
                    showToast('Copied to clipboard');
                    setTimeout(() => copyBtn.classList.remove('active'), 1200);
                } else {
                    showToast('Copy failed — select text manually');
                }
            }
            return;
        }

        const deleteBtn = e.target.closest('.btn-delete');
        if (deleteBtn) {
            const msgId = deleteBtn.getAttribute('data-msg-id');
            const idx = state.messages.findIndex(m => m.id === msgId);
            const allowZero = Boolean(state.activeStartEmpty || isAssistantMode());
            if (idx < 0 || (idx === 0 && !allowZero)) return;
            const target = state.messages[idx];
            if (target?.isError) {
                abortActiveStream();
                state.messages.splice(idx, 1);
                saveLocalState();
                renderChat();
                return;
            }
            showConfirm(
                'Rewind Conversation?',
                'Delete this message and any messages after it?',
                () => {
                    abortActiveStream();
                    state.messages = state.messages.slice(0, idx);
                    saveLocalState();
                    renderChat();
                    showToast('Rewound conversation');
                },
                'Delete'
            );
        }
    });

    // Scroll to bottom visibility
    chatViewportEl.addEventListener('scroll', () => {
        btnScrollBottomEl.classList.toggle('hidden', isNearBottom(140));
    }, { passive: true });
    btnScrollBottomEl.addEventListener('click', () => scrollToBottom(true));

    // Drawer openers
    document.getElementById('btn-open-models').addEventListener('click', () => openOverlay('drawer-models'));
    document.getElementById('btn-open-new-chat')?.addEventListener('click', () => {
        renderNewChatSheet();
        openOverlay('drawer-new-chat');
    });
    document.getElementById('btn-open-character').addEventListener('click', () => {
        syncSessionSettingsUI();
        renderSessionsList();
        openOverlay('drawer-character');
    });
    document.getElementById('btn-open-settings').addEventListener('click', () => openOverlay('drawer-persona'));
    document.getElementById('btn-open-gallery').addEventListener('click', () => {
        loadAndRenderGallery();
        openOverlay('drawer-gallery');
    });

    // Quick New Chat Sheet actions
    document.getElementById('btn-start-assistant-chat')?.addEventListener('click', () => {
        startAssistantSession(true, true);
        showToast('Freeform Assistant');
    });
    document.getElementById('btn-start-char-blank')?.addEventListener('click', () => {
        const picked = state.characters.find(c => c._id === state.newChatSelectedCharId) || state.characters[0];
        const incScenario = Boolean(document.getElementById('new-chat-include-scenario')?.checked);
        startEmptyCharacterSession(picked, incScenario, true, true);
        showToast(`Blank chat with ${picked?.name || 'character'}`);
    });
    document.getElementById('btn-start-char-intro')?.addEventListener('click', () => {
        const picked = state.characters.find(c => c._id === state.newChatSelectedCharId) || state.characters[0];
        startNewSession(0, true, picked);
        showToast(`New chat with ${picked?.name || 'character'}`);
    });

    // Session prompt & settings controls (debounced autosave)
    const onSessionConfigChange = (immediate = false) => {
        if (isAssistantMode()) {
            const styleLabels = {
                adaptive: 'Adaptive',
                roleplay: 'Roleplay',
                storyteller: 'Storyteller',
                chat: 'Helpful Chat'
            };
            const styleLabel = styleLabels[state.activeSessionConfig.stylePreset] || 'Adaptive';
            headerCharNameEl.textContent = state.activeSessionConfig.title.trim() || 'Assistant';
            headerStatusTextEl.textContent = `${styleLabel} • No character card`;
            const tagsEl = document.getElementById('card-char-tags');
            if (tagsEl) {
                tagsEl.innerHTML = ['No Character', styleLabel, state.activeSessionConfig.includePersona ? 'Persona On' : 'Persona Off']
                    .map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
            }
        }
        syncSessionSettingsUI();
        if (state.messages.length === 0) renderChat(false);
        if (immediate) saveLocalState();
        else saveLocalStateDebounced();
    };
    document.getElementById('session-title-input')?.addEventListener('input', (e) => {
        state.activeSessionConfig.title = e.target.value.slice(0, 80);
        onSessionConfigChange(false);
    });
    document.getElementById('session-style-select')?.addEventListener('change', (e) => {
        state.activeSessionConfig.stylePreset = e.target.value;
        onSessionConfigChange(true);
    });
    document.getElementById('session-system-prompt')?.addEventListener('input', (e) => {
        state.activeSessionConfig.systemPrompt = e.target.value.slice(0, 8000);
        onSessionConfigChange(false);
    });
    document.getElementById('session-include-persona')?.addEventListener('change', (e) => {
        state.activeSessionConfig.includePersona = Boolean(e.target.checked);
        onSessionConfigChange(true);
    });
    document.getElementById('session-include-card-scenario')?.addEventListener('change', (e) => {
        state.activeSessionConfig.includeCardScenario = Boolean(e.target.checked);
        onSessionConfigChange(true);
    });

    // Session search
    document.getElementById('input-search-sessions')?.addEventListener('input', (e) => {
        state.sessionSearchQuery = e.target.value || '';
        renderSessionsList();
    });

    // Delete imported character
    document.getElementById('btn-delete-char')?.addEventListener('click', () => {
        const c = state.activeChar;
        if (!c || c._builtin || c._id === 'luna') return;
        showConfirm(
            `Delete ${c.name}?`,
            'Remove this imported character card from storage? Saved chats will remain.',
            async () => {
                try {
                    const res = await fetch(apiUrl(`/api/characters/${encodeURIComponent(c._id)}`), { method: 'DELETE' });
                    if (!res.ok) {
                        const err = await res.json().catch(() => ({}));
                        throw new Error(err.error || 'Delete failed');
                    }
                    const listRes = await fetchWithTimeout(apiUrl('/api/characters'), { cache: 'no-store' }, 10000);
                    if (listRes.ok) {
                        const listData = await listRes.json();
                        state.characters = Array.isArray(listData) ? listData : state.characters;
                    }
                    const lunaChar = state.characters.find(x => x._id === 'luna') || state.characters[0] || null;
                    const lunaSess = Object.values(state.sessions)
                        .filter(s => s.mode !== 'assistant' && s.charId === 'luna' && s.messages?.length > 0)
                        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
                    if (lunaSess) switchSession(lunaSess.id);
                    else if (lunaChar) startNewSession(0, false, lunaChar);
                    else startAssistantSession(false, false);
                    showToast(`Removed ${c.name}`);
                } catch (err) {
                    showToast(err.message);
                }
            },
            'Delete'
        );
    });

    // Close buttons & backdrops
    document.querySelectorAll('.drawer-close-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-close');
            if (targetId) closeOverlay(targetId);
        });
    });

    document.querySelectorAll('.drawer-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeOverlay(overlay.id);
        });
    });

    window.addEventListener('popstate', () => {
        if (isClosingViaPopstate) {
            isClosingViaPopstate = false;
            return;
        }
        if (overlayStack.length > 0) {
            closeOverlay(overlayStack[overlayStack.length - 1], true);
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && overlayStack.length > 0) {
            closeOverlay(overlayStack[overlayStack.length - 1]);
        }
    });

    // Sliders (debounced localStorage write for buttery dragging)
    const sliderTemp = document.getElementById('slider-temp');
    sliderTemp.value = state.temperature;
    document.getElementById('val-temp').textContent = state.temperature.toFixed(2);
    sliderTemp.addEventListener('input', (e) => {
        state.temperature = parseFloat(e.target.value);
        document.getElementById('val-temp').textContent = state.temperature.toFixed(2);
        saveLocalStateDebounced();
    });

    const sliderTokens = document.getElementById('slider-tokens');
    sliderTokens.value = state.maxTokens;
    document.getElementById('val-tokens').textContent = state.maxTokens;
    sliderTokens.addEventListener('input', (e) => {
        state.maxTokens = parseInt(e.target.value, 10);
        document.getElementById('val-tokens').textContent = state.maxTokens;
        saveLocalStateDebounced();
    });

    // Persona form
    const personaNameInput = document.getElementById('persona-name');
    const personaDescInput = document.getElementById('persona-desc');
    personaNameInput.value = state.userPersona.name;
    personaDescInput.value = state.userPersona.description;

    document.getElementById('btn-save-persona').addEventListener('click', () => {
        state.userPersona.name = personaNameInput.value.trim() || 'Aymen';
        state.userPersona.description = personaDescInput.value.trim();
        saveLocalState();
        closeAllOverlays();
        showToast('Persona saved');
    });

    // Custom API form
    const customUrlInput = document.getElementById('custom-api-url');
    const customKeyInput = document.getElementById('custom-api-key');
    const customModelInput = document.getElementById('custom-model-id');
    customUrlInput.value = state.customApi.url || '';
    customKeyInput.value = state.customApi.key || '';
    customModelInput.value = state.customApi.model || '';

    document.getElementById('btn-save-custom-api').addEventListener('click', () => {
        const url = customUrlInput.value.trim();
        const key = customKeyInput.value.trim();
        const model = customModelInput.value.trim();
        if (!url || !key) {
            showToast('Enter both Custom API URL and Key');
            return;
        }
        if (!isSafeHttpUrl(url)) {
            showToast('Custom API URL must start with https:// or http://');
            return;
        }
        state.customApi = { url, key, model };
        state.useCustomApi = true;
        if (model) state.activeModelId = model;
        updateActiveModelPill();
        renderModelsList();
        saveLocalState();
        closeAllOverlays();
        showToast('Custom API enabled');
    });

    document.getElementById('btn-clear-custom-api').addEventListener('click', () => {
        state.useCustomApi = false;
        state.customApi = { url: '', key: '', model: '' };
        customUrlInput.value = '';
        customKeyInput.value = '';
        customModelInput.value = '';
        const def = state.models.find(m => m.default && m.hasKey) || state.models[0];
        if (def) state.activeModelId = def.id;
        updateActiveModelPill();
        renderModelsList();
        saveLocalState();
        showToast('Reverted to preset models');
    });

    // Import SillyTavern Card (.png or .json)
    document.getElementById('input-import-card').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const formData = new FormData();
        formData.append('card', file);

        try {
            showToast('Importing character card...');
            const res = await fetch(apiUrl('/api/characters/import'), {
                method: 'POST',
                body: formData
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Import failed');
            }
            const listRes = await fetchWithTimeout(apiUrl('/api/characters'), { cache: 'no-store' }, 10000);
            if (listRes.ok) {
                const listData = await listRes.json();
                state.characters = Array.isArray(listData) ? listData : state.characters;
            }
            const imported = state.characters.find(c => c._id === data.character._id) || data.character;
            startNewSession(0, true, imported);
            showToast(`Imported ${data.character.name}`);
        } catch (err) {
            showToast(err.message);
        } finally {
            e.target.value = '';
        }
    });

    // New Chat, Blank Start & Export
    document.getElementById('btn-new-chat').addEventListener('click', () => {
        if (isAssistantMode()) {
            if (state.messages.length === 0) {
                closeAllOverlays();
                chatInputEl?.focus();
                return;
            }
            showConfirm(
                'New Assistant Chat?',
                'Start a fresh empty Freeform Assistant chat? Your current conversation stays saved below.',
                () => startAssistantSession(true, true),
                'New Chat'
            );
            return;
        }
        showConfirm(
            'Start Fresh Chat?',
            'Start a new conversation with the active scenario? Your current chat stays saved below.',
            () => startNewSession(Math.max(0, state.activeScenarioIdx), true),
            'New Chat'
        );
    });

    document.getElementById('btn-new-blank-chat')?.addEventListener('click', () => {
        if (isAssistantMode()) {
            startAssistantSession(true, true);
            return;
        }
        startEmptyCharacterSession(state.activeChar, false, true, true);
        showToast(`Blank chat with ${getActiveDisplayName()}`);
    });

    document.getElementById('btn-export-chat').addEventListener('click', () => {
        const assistant = isAssistantMode();
        const label = assistant
            ? (state.activeSessionConfig.title.trim() || 'Freeform Assistant')
            : getActiveDisplayName();
        const subtitle = assistant
            ? 'Freeform Assistant'
            : (state.activeStartEmpty ? 'Blank Start' : `Scenario ${Math.max(0, state.activeScenarioIdx) + 1}`);
        const lines = [`# ${label} — ${subtitle}\n`];
        if (state.activeSessionConfig.systemPrompt.trim()) {
            lines.push(`**Story Prompt / Instructions**\n\n${state.activeSessionConfig.systemPrompt.trim()}\n`);
        }
        state.messages.filter(m => !m.isError).forEach(m => {
            const who = m.role === 'assistant' ? (assistant ? 'Assistant' : label) : (state.userPersona.name || 'You');
            lines.push(`**${who}**\n\n${m.content}\n`);
        });
        const blob = new Blob([lines.join('\n---\n\n')], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${sanitizeFilename(label)}_chat.md`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Exported chat to Markdown');
    });

    // Edit Modal
    document.getElementById('btn-close-edit').addEventListener('click', () => closeOverlay('modal-edit'));
    document.getElementById('btn-save-edit').addEventListener('click', () => {
        const msg = state.messages.find(m => m.id === state.editingMsgId);
        const updated = document.getElementById('edit-message-textarea').value.trim();
        if (msg && updated) {
            msg.content = updated;
            msg.isError = false;
            if (Array.isArray(msg.swipes)) {
                msg.swipes[msg.swipeIndex || 0] = updated;
            }
            saveLocalState();
            renderChat();
            showToast('Message updated');
        }
        closeOverlay('modal-edit');
    });

    document.getElementById('btn-save-edit-regen').addEventListener('click', async () => {
        const idx = state.messages.findIndex(m => m.id === state.editingMsgId);
        const updated = document.getElementById('edit-message-textarea').value.trim();
        if (idx === -1 || !updated) return;

        abortActiveStream();
        state.messages[idx].content = updated;
        state.messages = state.messages.slice(0, idx + 1);
        const assistantMsg = {
            id: genId('msg'),
            role: 'assistant',
            content: '',
            swipes: [],
            swipeIndex: 0,
            timestamp: Date.now()
        };
        state.messages.push(assistantMsg);
        closeOverlay('modal-edit');
        renderChat(true);
        await streamAssistantMessage(assistantMsg, { isSwipe: false });
    });

    // Custom Scene Prompt Modal
    document.getElementById('btn-close-scene-prompt')?.addEventListener('click', () => closeOverlay('modal-scene-prompt'));
    document.getElementById('btn-scene-auto')?.addEventListener('click', () => {
        const msgId = state.scenePromptMsgId;
        closeOverlay('modal-scene-prompt');
        if (msgId) triggerSceneGeneration(msgId, '');
    });
    document.getElementById('btn-scene-submit')?.addEventListener('click', () => {
        const msgId = state.scenePromptMsgId;
        const prompt = document.getElementById('scene-prompt-textarea').value.trim();
        closeOverlay('modal-scene-prompt');
        if (msgId) triggerSceneGeneration(msgId, prompt);
    });

    // Confirm Modal
    document.getElementById('btn-confirm-cancel').addEventListener('click', () => closeOverlay('modal-confirm'));
    document.getElementById('btn-confirm-cancel-x').addEventListener('click', () => closeOverlay('modal-confirm'));
    document.getElementById('btn-confirm-ok').addEventListener('click', () => {
        const cb = state.confirmCallback;
        state.confirmCallback = null;
        closeOverlay('modal-confirm');
        if (cb) cb();
    });

    // Lightbox
    lightboxCloseEl.addEventListener('click', () => closeOverlay('lightbox-modal'));
    lightboxModalEl.addEventListener('click', (e) => {
        if (e.target === lightboxModalEl) closeOverlay('lightbox-modal');
    });
    document.getElementById('lightbox-copy-prompt').addEventListener('click', async () => {
        const ok = await copyText(lightboxPromptEl.textContent || '');
        showToast(ok ? 'Prompt copied' : 'Copy failed');
    });
    lightboxDeleteEl.addEventListener('click', () => {
        const fname = state.lightboxFilename;
        if (!fname || !state.lightboxDeletable) return;
        showConfirm('Delete Scene Image?', 'Permanently delete this generated image?', async () => {
            try {
                const res = await fetch(apiUrl(`/api/scenes/${encodeURIComponent(fname)}`), { method: 'DELETE' });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.error || 'Failed to delete image');
                }
                purgeSceneFromSessions(fname);
                closeOverlay('lightbox-modal');
                loadAndRenderGallery();
                showToast('Image deleted');
            } catch (err) {
                showToast(err.message || 'Failed to delete image');
            }
        }, 'Delete');
    });
}

function setupTextareaAutoResize() {
    chatInputEl.addEventListener('input', () => {
        chatInputEl.style.height = 'auto';
        chatInputEl.style.height = Math.min(chatInputEl.scrollHeight, 132) + 'px';
    });
}

init();
