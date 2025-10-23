// Pump Fun Run content script
(function () {
  if (window.__PUMP_FUN_RUN_LOADED__) {
    return;
  }
  window.__PUMP_FUN_RUN_LOADED__ = true;

  const workerBase = globalThis.PREDICT_WORKER_BASE
    ? globalThis.PREDICT_WORKER_BASE
    : 'https://pumpredict-worker.example.workers.dev';
  const match = window.location.pathname.match(/\/coin\/([^/]+)/);
  if (!match) {
    return;
  }
  const pumpMint = match[1];
  const BRIDGE_SOURCE = 'pumpredict-game';
  const BRIDGE_TARGET = 'pumpredict-game-page';

  const state = {
    workerBase,
    pumpMint,
    bridgeReady: false,
    walletAddress: '',
    config: null,
    deposit: null,
    poolTotals: [],
    leaderboard: [],
    currentDay: new Date().toISOString().slice(0, 10),
    pumpMintInfo: null,
    statusTimeout: null,
    gameUnlocked: false,
    bestScore: null,
    runCount: 0,
  };

  const overlay = document.createElement('div');
  overlay.className = 'pump-game-root';
  const shadow = overlay.attachShadow({ mode: 'open' });
  shadow.innerHTML = templateHtml();
  document.body.appendChild(overlay);

  const elements = {
    connectBtn: shadow.querySelector('.pg-connect-btn'),
    walletDisplay: shadow.querySelector('.pg-wallet-address'),
    statusLine: shadow.querySelector('.pg-deposit-status'),
    tokenSelect: shadow.querySelector('.pg-token-select'),
    customMintRow: shadow.querySelector('.pg-custom-mint-row'),
    customDecimalsRow: shadow.querySelector('.pg-custom-decimals-row'),
    customMintInput: shadow.querySelector('.pg-mint-input'),
    customDecimalsInput: shadow.querySelector('.pg-decimals-input'),
    amountInput: shadow.querySelector('.pg-amount-input'),
    depositBtn: shadow.querySelector('.pg-deposit-btn'),
    poolDisplay: shadow.querySelector('.pg-pool-display'),
    minStakeDisplay: shadow.querySelector('.pg-min-stake'),
    pumpInfo: shadow.querySelector('.pg-pump-info'),
    pumpMintDisplay: shadow.querySelector('.pg-pump-mint'),
    leaderboardBody: shadow.querySelector('.pg-leaderboard-body'),
    leaderboardEmpty: shadow.querySelector('.pg-leaderboard-empty'),
    leaderboardDate: shadow.querySelector('.pg-leaderboard-date'),
    gameOverlay: shadow.querySelector('.pg-game-overlay'),
    readyPanel: shadow.querySelector('.pg-ready-state'),
    countdownPanel: shadow.querySelector('.pg-countdown'),
    finishedPanel: shadow.querySelector('.pg-finished'),
    startBtn: shadow.querySelector('.pg-start-btn'),
    restartBtn: shadow.querySelector('.pg-restart-btn'),
    scoreValue: shadow.querySelector('.pg-score-value'),
    liveScore: shadow.querySelector('.pg-live-score'),
    liveTime: shadow.querySelector('.pg-live-time'),
    liveCoins: shadow.querySelector('.pg-live-coins'),
    canvas: shadow.querySelector('.pg-canvas'),
    poolList: shadow.querySelector('.pg-pool-breakdown'),
    closeBtn: shadow.querySelector('.pg-close-btn'),
  };

  const ctx = elements.canvas.getContext('2d');

  const gameState = {
    active: false,
    countdownTimer: null,
    animationId: 0,
    keys: { left: false, right: false, jump: false },
    player: createPlayer(),
    gravity: 0.7,
    moveSpeed: 3.1,
    jumpVelocity: -11.6,
    cameraX: 0,
    platforms: [],
    pills: [],
    coinsCollected: 0,
    timeRemaining: 60,
    score: 0,
    maxDistance: 0,
    lastTimestamp: 0,
  };

  injectBridge();
  setupListeners();
  initialize();

  function initialize() {
    ensureBridge()
      .then(loadConfig)
      .then(() => {
        updateTokenMode();
        refreshAll();
        setInterval(refreshLeaderboard, 60000);
      })
      .catch((err) => {
        setStatus(`Failed to initialize: ${err && err.message ? err.message : err}`, 'error');
      });
  }

  function templateHtml() {
    return `
      <style>
        :host {
          all: initial;
        }
        .pump-game-root, .pump-game-panel {
          font-family: 'Press Start 2P', 'Roboto', 'Trebuchet MS', sans-serif;
        }
        .pump-game-panel {
          position: fixed;
          top: 20px;
          right: 20px;
          width: 420px;
          max-height: 90vh;
          overflow: hidden;
          background: linear-gradient(180deg, #1f3bd8 0%, #152583 100%);
          color: #fff;
          border-radius: 18px;
          box-shadow: 0 16px 32px rgba(0, 0, 0, 0.35);
          border: 3px solid #f6c101;
          display: flex;
          flex-direction: column;
          z-index: 999999;
        }
        .pg-header {
          padding: 16px 20px 12px;
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
        }
        .pg-title {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .pg-brand {
          font-size: 18px;
          letter-spacing: 1px;
          text-shadow: 2px 2px #f25c05;
        }
        .pg-sub {
          font-size: 11px;
          color: #ffd9a0;
          line-height: 1.2;
        }
        .pg-connect-btn, .pg-close-btn {
          font-family: inherit;
          font-size: 11px;
          padding: 8px 14px;
          border-radius: 12px;
          border: 2px solid #f8cf34;
          background: #f25c05;
          color: #fff;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .pg-close-btn {
          border-radius: 50%;
          width: 32px;
          height: 32px;
          padding: 0;
          font-size: 16px;
          line-height: 32px;
          text-align: center;
          background: rgba(0, 0, 0, 0.25);
          border-color: rgba(255, 255, 255, 0.6);
        }
        .pg-connect-btn.connected {
          background: #1acb57;
          border-color: #9df77a;
        }
        .pg-connect-btn:hover:not(:disabled), .pg-deposit-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 8px 12px rgba(0, 0, 0, 0.25);
        }
        .pg-connect-btn:disabled, .pg-deposit-btn:disabled, .pg-start-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .pg-body {
          overflow-y: auto;
          padding: 0 20px 16px;
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .pg-status {
          background: rgba(0, 0, 0, 0.2);
          border-radius: 14px;
          padding: 12px 14px;
          font-size: 11px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .pg-status-line {
          display: flex;
          justify-content: space-between;
          gap: 8px;
          align-items: center;
        }
        .pg-status-line .label {
          color: #ffd678;
        }
        .pg-wallet-address {
          font-size: 11px;
          color: #fff;
          font-weight: 600;
        }
        .pg-deposit-status {
          background: rgba(0,0,0,0.28);
          border-radius: 12px;
          padding: 8px 10px;
          font-size: 11px;
          line-height: 1.4;
          border: 1px solid rgba(255,255,255,0.1);
        }
        .pg-deposit-status[data-tone="error"] {
          border-color: #ff837a;
          color: #ffbcb5;
        }
        .pg-deposit-status[data-tone="success"] {
          border-color: #87ffab;
          color: #c7ffd5;
        }
        .pg-deposit {
          background: rgba(0,0,0,0.2);
          border-radius: 14px;
          padding: 14px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .pg-deposit label {
          font-size: 11px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .pg-deposit select, .pg-deposit input {
          font-family: inherit;
          font-size: 12px;
          padding: 8px 10px;
          border-radius: 10px;
          border: 1px solid rgba(255,255,255,0.4);
          background: rgba(10, 13, 60, 0.6);
          color: #fff;
        }
        .pg-deposit select:focus, .pg-deposit input:focus {
          outline: 2px solid #f6c101;
        }
        .pg-deposit-btn {
          margin-top: 4px;
          padding: 10px 12px;
          border-radius: 12px;
          border: 2px solid #f8cf34;
          background: linear-gradient(135deg, #fa9a1a, #f25c05);
          color: #fff;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .pg-deposit-hint {
          margin: 0;
          font-size: 10px;
          color: #fbe7c6;
          line-height: 1.4;
        }
        .pg-token-hints {
          font-size: 10px;
          color: #ffecb6;
          background: rgba(0,0,0,0.15);
          border-radius: 10px;
          padding: 8px 10px;
        }
        .hidden {
          display: none !important;
        }
        .pg-game {
          position: relative;
          border-radius: 14px;
          overflow: hidden;
          border: 2px solid rgba(255,255,255,0.25);
        }
        canvas.pg-canvas {
          width: 100%;
          height: auto;
          background: linear-gradient(180deg, #78c8ff 0%, #a6e4ff 60%, #ffe7a3 100%);
          display: block;
        }
        .pg-game-overlay {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-direction: column;
          gap: 12px;
          background: rgba(0,0,0,0.45);
          text-align: center;
          padding: 20px;
          box-sizing: border-box;
        }
        .pg-ready-state p {
          font-size: 12px;
          line-height: 1.5;
        }
        .pg-ready-state button,
        .pg-finished button {
          font-family: inherit;
          font-size: 12px;
          padding: 10px 16px;
          border-radius: 12px;
          border: 2px solid #f8cf34;
          background: #1acb57;
          color: #041736;
          font-weight: 700;
          cursor: pointer;
        }
        .pg-countdown {
          font-size: 48px;
          font-weight: 700;
          text-shadow: 2px 2px 0 #f25c05;
        }
        .pg-finished {
          display: flex;
          flex-direction: column;
          gap: 10px;
          font-size: 14px;
        }
        .pg-hud {
          position: absolute;
          top: 12px;
          left: 12px;
          display: flex;
          gap: 12px;
          font-size: 12px;
          background: rgba(0,0,0,0.25);
          padding: 8px 10px;
          border-radius: 10px;
        }
        .pg-hud span strong {
          color: #ffe95c;
        }
        .pg-leaderboard {
          background: rgba(0,0,0,0.2);
          border-radius: 14px;
          padding: 14px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .pg-leaderboard table {
          width: 100%;
          border-collapse: collapse;
          font-size: 11px;
        }
        .pg-leaderboard th, .pg-leaderboard td {
          padding: 6px 4px;
          border-bottom: 1px solid rgba(255,255,255,0.1);
        }
        .pg-leaderboard tbody tr:nth-child(odd) {
          background: rgba(255,255,255,0.05);
        }
        .pg-leaderboard tbody tr:first-child {
          background: rgba(255,199,0,0.25);
        }
        .pg-leaderboard-empty {
          font-size: 10px;
          color: #ffe4ba;
        }
        .pg-pool-breakdown {
          margin: 4px 0 0;
          padding: 0;
          list-style: none;
          display: flex;
          flex-wrap: wrap;
          gap: 4px 8px;
          font-size: 10px;
          color: #ffe7c6;
        }
        .pg-pool-breakdown li {
          background: rgba(0,0,0,0.18);
          padding: 4px 8px;
          border-radius: 10px;
        }
      </style>
      <div class="pump-game-panel">
        <div class="pg-header">
          <div class="pg-title">
            <div class="pg-brand">Pump Fun Run</div>
            <div class="pg-sub">Stake 100 tokens, catch Pump Pills, and win today's pool.</div>
          </div>
          <button class="pg-close-btn" title="Hide Pump Fun Run">×</button>
          <button class="pg-connect-btn">Connect Wallet</button>
        </div>
        <div class="pg-body">
          <section class="pg-status">
            <div class="pg-status-line"><span class="label">Wallet</span><span class="value pg-wallet-address">Not connected</span></div>
            <div class="pg-status-line"><span class="label">Today's Pool</span><span class="value pg-pool-display">–</span></div>
            <ul class="pg-pool-breakdown"></ul>
            <div class="pg-status-line"><span class="label">Minimum Stake</span><span class="value"><span class="pg-min-stake">100</span> tokens</span></div>
            <div class="pg-deposit-status" data-tone="info">Stake at least 100 tokens in SOL or an SPL mint to unlock the game.</div>
          </section>
          <section class="pg-deposit">
            <h3 style="margin:0;font-size:12px;color:#ffe68a;">Stake to Enter</h3>
            <label>Token Type
              <select class="pg-token-select">
                <option value="SOL">SOL</option>
                <option value="PUMP">Pump.fun Coin</option>
                <option value="CUSTOM">Custom SPL Mint</option>
              </select>
            </label>
            <div class="pg-token-hints pg-pump-info hidden">Using Pump.fun mint: <span class="pg-pump-mint"></span></div>
            <label class="pg-custom-mint-row hidden">Mint Address
              <input class="pg-mint-input" placeholder="Enter SPL mint address" />
            </label>
            <label class="pg-custom-decimals-row hidden">Token Decimals
              <input class="pg-decimals-input" type="number" min="0" max="12" value="6" />
            </label>
            <label>Stake Amount
              <input class="pg-amount-input" type="number" min="100" step="1" value="100" />
            </label>
            <button class="pg-deposit-btn">Stake 100 tokens</button>
            <p class="pg-deposit-hint">All entries join today's reward pool. The top score at midnight UTC wins the lot.</p>
          </section>
          <section class="pg-game">
            <canvas class="pg-canvas" width="640" height="360"></canvas>
            <div class="pg-hud"><span>Score: <strong class="pg-live-score">0</strong></span><span>Time: <strong class="pg-live-time">60</strong>s</span><span>Pills: <strong class="pg-live-coins">0</strong></span></div>
            <div class="pg-game-overlay">
              <div class="pg-ready-state">
                <p>Collect Pump Pills and avoid the pits! Use ← → to run, Space to jump. Highest score today takes the pool.</p>
                <button class="pg-start-btn" disabled>Start Run</button>
              </div>
              <div class="pg-countdown hidden">3</div>
              <div class="pg-finished hidden">
                <p class="pg-score-line">Your Score: <span class="pg-score-value">0</span></p>
                <button class="pg-restart-btn">Run it back</button>
              </div>
            </div>
          </section>
          <section class="pg-leaderboard">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <h3 style="margin:0;font-size:12px;color:#ffe68a;">Daily Leaderboard</h3>
              <span class="pg-leaderboard-date" style="font-size:10px;color:#ffe4ba;"></span>
            </div>
            <table>
              <thead>
                <tr><th>#</th><th>Player</th><th>Score</th><th>Stake</th></tr>
              </thead>
              <tbody class="pg-leaderboard-body"></tbody>
            </table>
            <p class="pg-leaderboard-empty hidden">No runs recorded today yet. Stake and set the pace!</p>
          </section>
        </div>
      </div>
    `;
  }
  function injectBridge() {
    if (document.getElementById('pumpredict-game-bridge')) {
      return;
    }
    const script = document.createElement('script');
    script.id = 'pumpredict-game-bridge';
    script.type = 'text/javascript';
    script.textContent = '(' + pumpGameBridge.toString() + ')();';
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  }

  function setupListeners() {
    elements.connectBtn.addEventListener('click', onConnectClick);
    elements.depositBtn.addEventListener('click', onStakeClick);
    elements.tokenSelect.addEventListener('change', updateTokenMode);
    elements.startBtn.addEventListener('click', startRun);
    elements.restartBtn.addEventListener('click', () => {
      elements.finishedPanel.classList.add('hidden');
      elements.gameOverlay.classList.remove('hidden');
      elements.readyPanel.classList.remove('hidden');
      updateRunAvailability();
    });
    elements.closeBtn.addEventListener('click', () => {
      overlay.style.display = 'none';
    });
    window.addEventListener('message', onBridgeMessage, false);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
  }

  function ensureBridge() {
    return callBridge('PUMP_GAME_PING', {}).then(() => {
      state.bridgeReady = true;
    });
  }

  let bridgeSeq = 0;
  const bridgeRequests = new Map();

  function callBridge(type, payload) {
    const id = ++bridgeSeq;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        bridgeRequests.delete(id);
        reject(new Error('Wallet bridge timeout'));
      }, 20000);
      bridgeRequests.set(id, { resolve, reject, timeout });
      window.postMessage({ source: BRIDGE_SOURCE, type, id, payload }, '*');
    });
  }

  function onBridgeMessage(event) {
    const data = event.data;
    if (!data || data.source !== BRIDGE_TARGET) {
      return;
    }
    const request = bridgeRequests.get(data.id);
    if (!request) {
      return;
    }
    clearTimeout(request.timeout);
    bridgeRequests.delete(data.id);
    if (data.success) {
      request.resolve(data.payload || {});
    } else {
      request.reject(new Error(data.error || 'Wallet rejected request'));
    }
  }

  function loadConfig() {
    return fetch(`${state.workerBase}/game/config`)
      .then((res) => res.json())
      .then((config) => {
        state.config = config;
        elements.minStakeDisplay.textContent = config.minStake;
        setStatus('Stake 100 tokens to unlock today\'s run. Good luck!', 'info');
      });
  }

  function refreshAll() {
    refreshLeaderboard();
    if (state.walletAddress) {
      refreshStatus();
    }
  }

  function refreshLeaderboard() {
    fetch(`${state.workerBase}/game/leaderboard?day=${state.currentDay}`)
      .then((res) => res.json())
      .then((data) => {
        state.leaderboard = data.leaderboard || [];
        state.poolTotals = data.poolTotals || [];
        elements.leaderboardDate.textContent = `Ends ${formatEnd(data.resolvesAt)}`;
        renderLeaderboard();
        renderPoolTotals();
      })
      .catch((err) => console.warn('Failed to fetch leaderboard', err));
  }

  function refreshStatus() {
    if (!state.walletAddress) return;
    fetch(`${state.workerBase}/game/status?wallet=${state.walletAddress}&day=${state.currentDay}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.deposit) {
          state.deposit = data.deposit;
          state.gameUnlocked = true;
          setStatus(`Staked ${data.deposit.amount} ${formatTokenLabel(data.deposit)} — ready to run!`, 'success');
        }
        if (data.score) {
          state.bestScore = data.score.score;
        }
        state.poolTotals = data.poolTotals || [];
        renderPoolTotals();
        updateRunAvailability();
      })
      .catch((err) => console.warn('Status fetch failed', err));
  }

  function onConnectClick() {
    elements.connectBtn.disabled = true;
    callBridge('PUMP_GAME_CONNECT', {})
      .then((resp) => {
        const pubkey = resp.publicKey;
        if (!pubkey) {
          throw new Error('Wallet did not provide a public key');
        }
        state.walletAddress = pubkey;
        elements.connectBtn.classList.add('connected');
        elements.connectBtn.textContent = 'Wallet Connected';
        elements.walletDisplay.textContent = shorten(pubkey);
        setStatus('Wallet connected. Stake 100 tokens to enter.', 'info');
        refreshStatus();
      })
      .catch((err) => {
        setStatus(err.message || 'Wallet connection failed', 'error');
      })
      .finally(() => {
        elements.connectBtn.disabled = false;
      });
  }

  function onStakeClick() {
    if (!state.walletAddress) {
      setStatus('Connect your Solana wallet first.', 'error');
      return;
    }
    if (!state.config) {
      setStatus('Config not loaded yet. Try again in a moment.', 'error');
      return;
    }
    const amountStr = String(elements.amountInput.value || '').trim();
    const amount = parseFloat(amountStr);
    if (!Number.isFinite(amount) || amount < state.config.minStake) {
      setStatus(`Stake must be at least ${state.config.minStake}.`, 'error');
      return;
    }
    const tokenType = elements.tokenSelect.value;
    const payload = { amount: amountStr, minStake: state.config.minStake, poolAddress: state.config.poolAuthority };
    let mintAddress = null;
    let decimals = 6;

    if (tokenType === 'PUMP') {
      mintAddress = state.pumpMint;
      elements.pumpMintDisplay.textContent = mintAddress;
    } else if (tokenType === 'CUSTOM') {
      mintAddress = (elements.customMintInput.value || '').trim();
      if (!mintAddress) {
        setStatus('Enter the custom SPL mint address you want to stake.', 'error');
        return;
      }
      decimals = parseInt(elements.customDecimalsInput.value, 10);
      if (!Number.isFinite(decimals) || decimals < 0 || decimals > 12) {
        setStatus('Provide a valid decimals value between 0 and 12.', 'error');
        return;
      }
    }

    elements.depositBtn.disabled = true;
    setStatus('Requesting stake transaction…', 'info');

    const bridgeCall = tokenType === 'SOL'
      ? callBridge('PUMP_GAME_DEPOSIT_SOL', Object.assign({}, payload))
      : fetchDecimals(mintAddress).then((mintInfo) => {
          const decimalsToUse = tokenType === 'CUSTOM' ? decimals : mintInfo.decimals;
          return callBridge('PUMP_GAME_DEPOSIT_SPL', Object.assign({}, payload, {
            mintAddress,
            decimals: decimalsToUse,
            tokenType,
          }));
        });

    bridgeCall
      .then((result) => {
        const record = {
          wallet: state.walletAddress,
          signature: result.signature,
          amount: amount,
          decimals: result.decimals,
          mintAddress: result.mintAddress || mintAddress,
          tokenType: tokenType,
        };
        return recordStake(record);
      })
      .then(() => {
        setStatus('Stake confirmed! Press Start Run to play.', 'success');
        refreshLeaderboard();
      })
      .catch((err) => {
        setStatus(err.message || 'Stake transaction failed', 'error');
      })
      .finally(() => {
        elements.depositBtn.disabled = false;
        updateRunAvailability();
      });
  }

  function fetchDecimals(mintAddress) {
    if (!mintAddress) {
      return Promise.resolve({ decimals: 6 });
    }
    if (state.pumpMintInfo && state.pumpMintInfo.mint === mintAddress) {
      return Promise.resolve(state.pumpMintInfo);
    }
    return callBridge('PUMP_GAME_FETCH_MINT_INFO', { mintAddress })
      .then((info) => {
        const decimals = Number.isFinite(info.decimals) ? info.decimals : 6;
        const mintInfo = { decimals, mint: mintAddress };
        state.pumpMintInfo = mintInfo;
        return mintInfo;
      })
      .catch((err) => {
        console.warn('Failed to fetch mint info', err);
        return { decimals: 6, mint: mintAddress };
      });
  }

  function recordStake(entry) {
    return fetch(`${state.workerBase}/game/deposit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        wallet: entry.wallet,
        signature: entry.signature,
        amount: entry.amount,
        decimals: entry.decimals,
        tokenType: entry.tokenType,
        mintAddress: entry.mintAddress,
        day: state.currentDay,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          return res.json().then((body) => {
            throw new Error(body.error || 'Failed to record stake');
          });
        }
        return res.json();
      })
      .then((data) => {
        state.deposit = data.deposit;
        state.poolTotals = data.poolTotals || [];
        state.gameUnlocked = true;
        renderPoolTotals();
        updateRunAvailability();
      });
  }

  function updateTokenMode() {
    const tokenType = elements.tokenSelect.value;
    if (tokenType === 'SOL') {
      elements.pumpInfo.classList.add('hidden');
      elements.customMintRow.classList.add('hidden');
      elements.customDecimalsRow.classList.add('hidden');
      elements.depositBtn.textContent = 'Stake 100 SOL';
    } else if (tokenType === 'PUMP') {
      elements.pumpInfo.classList.remove('hidden');
      elements.pumpMintDisplay.textContent = pumpMint;
      elements.customMintRow.classList.add('hidden');
      elements.customDecimalsRow.classList.add('hidden');
      elements.depositBtn.textContent = 'Stake 100 Pump.fun tokens';
    } else {
      elements.pumpInfo.classList.add('hidden');
      elements.customMintRow.classList.remove('hidden');
      elements.customDecimalsRow.classList.remove('hidden');
      elements.depositBtn.textContent = 'Stake 100 custom tokens';
    }
  }

  function setStatus(message, tone) {
    elements.statusLine.textContent = message;
    elements.statusLine.setAttribute('data-tone', tone || 'info');
    if (state.statusTimeout) {
      clearTimeout(state.statusTimeout);
    }
    if (tone === 'success') {
      state.statusTimeout = setTimeout(() => {
        if (state.deposit) {
          elements.statusLine.textContent = `Staked ${state.deposit.amount} ${formatTokenLabel(state.deposit)} — ready to run!`;
        }
      }, 5000);
    }
  }

  function renderLeaderboard() {
    const body = elements.leaderboardBody;
    body.innerHTML = '';
    if (!state.leaderboard || state.leaderboard.length === 0) {
      elements.leaderboardEmpty.classList.remove('hidden');
      return;
    }
    elements.leaderboardEmpty.classList.add('hidden');
    state.leaderboard.slice(0, 10).forEach((entry) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${entry.rank}</td><td>${shorten(entry.wallet)}</td><td>${entry.score}</td><td>${formatStake(entry)}</td>`;
      body.appendChild(tr);
    });
  }

  function renderPoolTotals() {
    const list = elements.poolList;
    list.innerHTML = '';
    if (!state.poolTotals || state.poolTotals.length === 0) {
      elements.poolDisplay.textContent = 'No stakes yet';
      return;
    }
    const summary = state.poolTotals.map((item) => `${formatNumber(item.amount)} ${item.tokenType === 'SOL' ? 'SOL' : 'tokens'}`).join(' · ');
    elements.poolDisplay.textContent = summary;
    state.poolTotals.forEach((item) => {
      const li = document.createElement('li');
      const label = item.tokenType === 'SOL' ? 'SOL' : shorten(item.mint || item.tokenKey || '');
      li.textContent = `${formatNumber(item.amount)} ${label}`;
      list.appendChild(li);
    });
  }

  function formatStake(entry) {
    if (!entry) return '—';
    if (entry.tokenType === 'SOL') {
      return `${formatNumber(entry.amount)} SOL`;
    }
    return `${formatNumber(entry.amount)} SPL`;
  }

  function formatTokenLabel(entry) {
    if (!entry) return 'tokens';
    if (entry.tokenType === 'SOL') return 'SOL';
    if (entry.tokenType === 'PUMP') return 'Pump.fun tokens';
    return 'tokens';
  }

  function updateRunAvailability() {
    const unlocked = !!state.deposit;
    state.gameUnlocked = unlocked;
    elements.startBtn.disabled = !unlocked;
    if (unlocked) {
      elements.readyPanel.querySelector('p').textContent = 'You are staked in! Use ← → to move and Space to jump. Collect Pump Pills and beat the high score.';
    }
  }
  function startRun() {
    if (!state.gameUnlocked) {
      setStatus('Stake first to play.', 'error');
      return;
    }
    if (gameState.active) {
      return;
    }
    state.runCount += 1;
    prepareRun();
    elements.readyPanel.classList.add('hidden');
    elements.finishedPanel.classList.add('hidden');
    elements.gameOverlay.classList.remove('hidden');
    elements.countdownPanel.classList.remove('hidden');
    runCountdown(3, () => {
      elements.countdownPanel.classList.add('hidden');
      elements.gameOverlay.classList.add('hidden');
      beginGameplay();
    });
  }

  function prepareRun() {
    gameState.active = false;
    cancelAnimationFrame(gameState.animationId);
    if (gameState.countdownTimer) {
      clearInterval(gameState.countdownTimer);
    }
    gameState.player = createPlayer();
    gameState.cameraX = 0;
    gameState.platforms = buildPlatforms();
    gameState.pills = scatterPills(gameState.platforms);
    gameState.coinsCollected = 0;
    gameState.timeRemaining = 60;
    gameState.score = 0;
    gameState.maxDistance = 0;
    gameState.lastTimestamp = 0;
    gameState.keys = { left: false, right: false, jump: false };
    updateHud();
    drawScene();
  }

  function runCountdown(start, onComplete) {
    let current = start;
    elements.countdownPanel.textContent = current;
    if (gameState.countdownTimer) {
      clearInterval(gameState.countdownTimer);
    }
    gameState.countdownTimer = setInterval(() => {
      current -= 1;
      if (current > 0) {
        elements.countdownPanel.textContent = current;
      } else {
        clearInterval(gameState.countdownTimer);
        elements.countdownPanel.textContent = 'GO!';
        setTimeout(onComplete, 320);
      }
    }, 700);
  }

  function beginGameplay() {
    gameState.active = true;
    gameState.lastTimestamp = performance.now();
    const step = (timestamp) => {
      if (!gameState.active) {
        return;
      }
      const delta = Math.min(32, timestamp - gameState.lastTimestamp);
      gameState.lastTimestamp = timestamp;
      updateGame(delta / 16.67);
      drawScene();
      gameState.animationId = requestAnimationFrame(step);
    };
    gameState.animationId = requestAnimationFrame(step);
  }

  function updateGame(delta) {
    gameState.timeRemaining -= delta;
    if (gameState.timeRemaining <= 0) {
      finishRun();
      return;
    }
    const player = gameState.player;
    const acceleration = gameState.moveSpeed;
    if (gameState.keys.left) {
      player.vx = -acceleration;
    } else if (gameState.keys.right) {
      player.vx = acceleration;
    } else {
      player.vx = 0;
    }
    player.x += player.vx * delta * 6;
    player.vy += gameState.gravity * delta * 6;
    player.y += player.vy * delta * 6;

    const groundY = 300;
    if (player.y + player.height >= groundY) {
      player.y = groundY - player.height;
      player.vy = 0;
      player.onGround = true;
    } else {
      player.onGround = false;
    }

    for (const platform of gameState.platforms) {
      if (platform === gameState.platforms[0]) continue;
      if (
        player.x < platform.x + platform.width &&
        player.x + player.width > platform.x &&
        player.y + player.height > platform.y &&
        player.y + player.height < platform.y + platform.height + 18 &&
        player.vy >= 0
      ) {
        player.y = platform.y - player.height;
        player.vy = 0;
        player.onGround = true;
      }
    }

    if (player.y > elements.canvas.height) {
      finishRun();
      return;
    }

    gameState.cameraX = Math.max(0, player.x - 200);
    gameState.maxDistance = Math.max(gameState.maxDistance, player.x);

    gameState.pills.forEach((pill) => {
      if (pill.collected) return;
      const centerX = player.x + player.width / 2;
      const centerY = player.y + player.height / 2;
      const dx = centerX - pill.x;
      const dy = centerY - pill.y;
      if (Math.sqrt(dx * dx + dy * dy) < pill.radius + 18) {
        pill.collected = true;
        gameState.coinsCollected += pill.value;
      }
    });

    const baseScore = gameState.coinsCollected * 120;
    const distanceScore = Math.floor(gameState.maxDistance * 0.8);
    const timeBonus = Math.max(0, Math.floor(gameState.timeRemaining)) * 5;
    gameState.score = baseScore + distanceScore + timeBonus;
    updateHud();
  }

  function drawScene() {
    const width = elements.canvas.width;
    const height = elements.canvas.height;
    ctx.clearRect(0, 0, width, height);
    drawBackground(width, height);
    ctx.save();
    ctx.translate(-gameState.cameraX, 0);
    drawPlatforms();
    drawPills();
    drawPlayer();
    ctx.restore();
  }

  function drawBackground(width, height) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#72d0ff');
    gradient.addColorStop(0.6, '#9fe5ff');
    gradient.addColorStop(1, '#ffe7a3');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) {
      const x = (i * 220 + (performance.now() / 40)) % (width + 200) - 150;
      ctx.beginPath();
      ctx.ellipse(x, 80 + i * 20, 70, 24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPlatforms() {
    ctx.fillStyle = '#8b4513';
    gameState.platforms.forEach((platform) => {
      ctx.fillRect(platform.x, platform.y, platform.width, platform.height);
      ctx.fillStyle = '#3e6b0b';
      ctx.fillRect(platform.x, platform.y - 6, platform.width, 6);
      ctx.fillStyle = '#8b4513';
    });
  }

  function drawPills() {
    gameState.pills.forEach((pill) => {
      if (pill.collected) return;
      ctx.save();
      ctx.translate(pill.x, pill.y);
      ctx.rotate(Math.sin(performance.now() / 500 + pill.x) * 0.2);
      ctx.fillStyle = '#ff4d6d';
      ctx.beginPath();
      ctx.ellipse(0, 0, pill.radius, pill.radius * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe168';
      ctx.fillRect(-1, -pill.radius * 0.6, 2, pill.radius * 1.2);
      ctx.restore();
    });
  }

  function drawPlayer() {
    const player = gameState.player;
    ctx.fillStyle = '#ff1d25';
    ctx.fillRect(player.x, player.y, player.width, player.height);
    ctx.fillStyle = '#ffe6a7';
    ctx.fillRect(player.x + 6, player.y + 6, player.width - 12, player.height - 12);
    ctx.fillStyle = '#002b5b';
    ctx.fillRect(player.x + 4, player.y + player.height - 10, player.width - 8, 10);
    ctx.fillStyle = '#ff1d25';
    ctx.fillRect(player.x + 2, player.y - 8, player.width - 4, 10);
  }

  function updateHud() {
    elements.liveScore.textContent = Math.max(0, Math.floor(gameState.score));
    elements.liveTime.textContent = Math.max(0, Math.ceil(gameState.timeRemaining));
    elements.liveCoins.textContent = gameState.coinsCollected;
  }

  function finishRun() {
    if (!gameState.active) {
      return;
    }
    gameState.active = false;
    cancelAnimationFrame(gameState.animationId);
    elements.gameOverlay.classList.remove('hidden');
    elements.finishedPanel.classList.remove('hidden');
    elements.readyPanel.classList.add('hidden');
    elements.countdownPanel.classList.add('hidden');
    const finalScore = Math.max(0, Math.floor(gameState.score));
    elements.scoreValue.textContent = finalScore;
    submitScore(finalScore);
  }

  function submitScore(score) {
    if (!state.walletAddress || !state.gameUnlocked) {
      return;
    }
    fetch(`${state.workerBase}/game/submit-score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        wallet: state.walletAddress,
        score,
        day: state.currentDay,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          return res.json().then((body) => {
            throw new Error(body.error || 'Unable to submit score');
          });
        }
        return res.json();
      })
      .then((data) => {
        state.leaderboard = data.leaderboard || [];
        state.poolTotals = data.poolTotals || [];
        renderLeaderboard();
        renderPoolTotals();
        setStatus(`Score submitted! You posted ${score} points.`, 'success');
      })
      .catch((err) => {
        setStatus(err.message || 'Failed to submit score', 'error');
      });
  }

  function handleKeyDown(event) {
    if (!state.gameUnlocked) return;
    if (['ArrowLeft', 'ArrowRight', ' '].includes(event.key)) {
      event.preventDefault();
    }
    if (!gameState.active) {
      return;
    }
    if (event.key === 'ArrowLeft') gameState.keys.left = true;
    if (event.key === 'ArrowRight') gameState.keys.right = true;
    if ((event.key === ' ' || event.key === 'ArrowUp') && gameState.player.onGround) {
      gameState.player.vy = gameState.jumpVelocity;
      gameState.player.onGround = false;
    }
  }

  function handleKeyUp(event) {
    if (!state.gameUnlocked) return;
    if (!gameState.active) {
      return;
    }
    if (event.key === 'ArrowLeft') gameState.keys.left = false;
    if (event.key === 'ArrowRight') gameState.keys.right = false;
  }

  function createPlayer() {
    return { x: 40, y: 260, width: 28, height: 34, vx: 0, vy: 0, onGround: true };
  }

  function buildPlatforms() {
    const groundY = 300;
    return [
      { x: -200, y: groundY, width: 2200, height: 80 },
      { x: 140, y: groundY - 80, width: 180, height: 14 },
      { x: 360, y: groundY - 140, width: 160, height: 14 },
      { x: 580, y: groundY - 60, width: 180, height: 14 },
      { x: 840, y: groundY - 120, width: 200, height: 14 },
      { x: 1110, y: groundY - 180, width: 180, height: 14 },
      { x: 1380, y: groundY - 110, width: 180, height: 14 },
      { x: 1660, y: groundY - 160, width: 200, height: 14 },
      { x: 1950, y: groundY - 90, width: 200, height: 14 },
    ];
  }

  function scatterPills(platforms) {
    const pills = [];
    platforms.forEach((platform, index) => {
      if (index === 0) {
        for (let i = 0; i < 10; i++) {
          pills.push({ x: 80 + i * 140, y: platform.y - 26, radius: 12, value: 1, collected: false });
        }
        return;
      }
      const count = Math.max(2, Math.floor(platform.width / 50));
      for (let i = 0; i < count; i++) {
        const margin = 20;
        const x = platform.x + margin + (i / count) * (platform.width - margin * 2);
        const y = platform.y - 24;
        pills.push({ x, y, radius: 11 + (i % 2 === 0 ? 2 : 0), value: 1 + (i % 3 === 0 ? 1 : 0), collected: false });
      }
    });
    return pills;
  }

  function shorten(address) {
    if (!address) return '';
    return `${address.slice(0, 4)}…${address.slice(-4)}`;
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function formatEnd(iso) {
    if (!iso) return 'today';
    try {
      const date = new Date(iso);
      return `${date.toUTCString().replace(':00 GMT', ' UTC')}`;
    } catch (err) {
      return 'today';
    }
  }
  function pumpGameBridge() {
    const SOURCE = 'pumpredict-game';
    const TARGET = 'pumpredict-game-page';
    const RPC_ENDPOINT = 'https://api.mainnet-beta.solana.com';
    const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvR93d9h9sWo4rShpzb7Rk59DyXj3gTZRkz';
    let solanaWeb3Ref = null;
    let connection = null;

    function loadScript(src) {
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load ' + src));
        document.head.appendChild(script);
      });
    }

    async function ensureWeb3() {
      if (solanaWeb3Ref) return solanaWeb3Ref;
      if (!window.solanaWeb3) {
        await loadScript('https://unpkg.com/@solana/web3.js@1.77.2/lib/index.iife.min.js');
      }
      if (!window.solanaWeb3) {
        throw new Error('Unable to load @solana/web3.js');
      }
      solanaWeb3Ref = window.solanaWeb3;
      return solanaWeb3Ref;
    }

    async function ensureConnection() {
      if (connection) return connection;
      const web3 = await ensureWeb3();
      connection = new web3.Connection(RPC_ENDPOINT, 'confirmed');
      return connection;
    }

    function respond(id, payload) {
      window.postMessage({ source: TARGET, id, success: true, payload }, '*');
    }

    function respondError(id, error) {
      const message = error && error.message ? error.message : String(error);
      window.postMessage({ source: TARGET, id, success: false, error: message }, '*');
    }

    function decimalToBigInt(amount, decimals) {
      const value = String(amount || '').trim();
      if (!value) throw new Error('Amount is required');
      if (!/^\d+(\.\d+)?$/.test(value)) throw new Error('Invalid amount');
      const [whole, fraction = ''] = value.split('.');
      const padded = (fraction + '0'.repeat(decimals)).slice(0, decimals);
      const wholeBig = BigInt(whole);
      const fractionBig = BigInt(padded || '0');
      return wholeBig * (10n ** BigInt(decimals)) + fractionBig;
    }

    function buildCreateAtaInstruction(web3, payer, ata, owner, mint) {
      return new web3.TransactionInstruction({
        programId: new web3.PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID),
        keys: [
          { pubkey: payer, isSigner: true, isWritable: true },
          { pubkey: ata, isSigner: false, isWritable: true },
          { pubkey: owner, isSigner: false, isWritable: false },
          { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: new web3.PublicKey(TOKEN_PROGRAM_ID), isSigner: false, isWritable: false },
          { pubkey: web3.SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
        ],
        data: new Uint8Array([]),
      });
    }

    function buildTransferInstruction(web3, source, destination, owner, amountBigInt) {
      const data = new Uint8Array(9);
      data[0] = 3; // Transfer instruction
      let value = amountBigInt;
      for (let i = 0; i < 8; i++) {
        data[1 + i] = Number(value & 0xffn);
        value >>= 8n;
      }
      return new web3.TransactionInstruction({
        programId: new web3.PublicKey(TOKEN_PROGRAM_ID),
        keys: [
          { pubkey: source, isSigner: false, isWritable: true },
          { pubkey: destination, isSigner: false, isWritable: true },
          { pubkey: owner, isSigner: true, isWritable: false },
        ],
        data,
      });
    }

    async function getAssociatedTokenAddress(web3, owner, mint) {
      const [ata] = await web3.PublicKey.findProgramAddress(
        [owner.toBuffer(), new web3.PublicKey(TOKEN_PROGRAM_ID).toBuffer(), mint.toBuffer()],
        new web3.PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID)
      );
      return ata;
    }

    async function ensureWalletConnected() {
      const wallet = window.solana;
      if (!wallet) {
        throw new Error('No Solana wallet detected. Install Phantom or a compatible wallet.');
      }
      if (!wallet.publicKey) {
        await wallet.connect();
      }
      if (!wallet.publicKey) {
        throw new Error('Wallet connection rejected');
      }
      return wallet;
    }

    window.addEventListener('message', async (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== SOURCE) return;
      const { type, id, payload } = data;
      try {
        if (type === 'PUMP_GAME_PING') {
          await ensureWeb3();
          respond(id, { ready: true });
          return;
        }
        if (type === 'PUMP_GAME_CONNECT') {
          const wallet = await ensureWalletConnected();
          respond(id, { publicKey: wallet.publicKey.toString() });
          return;
        }
        if (type === 'PUMP_GAME_FETCH_MINT_INFO') {
          const web3 = await ensureWeb3();
          const conn = await ensureConnection();
          const mintAddress = payload && payload.mintAddress;
          if (!mintAddress) throw new Error('mintAddress required');
          const mint = new web3.PublicKey(mintAddress);
          const info = await conn.getParsedAccountInfo(mint);
          const decimals = info?.value?.data?.parsed?.info?.decimals;
          respond(id, { decimals });
          return;
        }
        if (type === 'PUMP_GAME_DEPOSIT_SOL') {
          const web3 = await ensureWeb3();
          const conn = await ensureConnection();
          const wallet = await ensureWalletConnected();
          const poolAddress = payload.poolAddress;
          if (!poolAddress) throw new Error('poolAddress required');
          const amountBig = decimalToBigInt(payload.amount, 9);
          const minBig = decimalToBigInt(payload.minStake || 0, 9);
          if (amountBig < minBig) throw new Error('Amount below minimum stake');
          const tx = new web3.Transaction();
          tx.add(web3.SystemProgram.transfer({
            fromPubkey: wallet.publicKey,
            toPubkey: new web3.PublicKey(poolAddress),
            lamports: Number(amountBig),
          }));
          tx.feePayer = wallet.publicKey;
          const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
          tx.recentBlockhash = blockhash;
          const result = await wallet.signAndSendTransaction(tx);
          const signature = result.signature || result;
          await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
          respond(id, { signature, amount: payload.amount, decimals: 9, tokenType: 'SOL' });
          return;
        }
        if (type === 'PUMP_GAME_DEPOSIT_SPL') {
          const web3 = await ensureWeb3();
          const conn = await ensureConnection();
          const wallet = await ensureWalletConnected();
          const mintAddress = payload.mintAddress;
          const decimals = Number(payload.decimals || 0);
          if (!mintAddress) throw new Error('mintAddress required');
          const mint = new web3.PublicKey(mintAddress);
          const poolAddress = payload.poolAddress;
          if (!poolAddress) throw new Error('poolAddress required');
          const ownerAta = await getAssociatedTokenAddress(web3, wallet.publicKey, mint);
          const ownerInfo = await conn.getAccountInfo(ownerAta);
          if (!ownerInfo) throw new Error('You do not hold this token.');
          const poolPubkey = new web3.PublicKey(poolAddress);
          const poolAta = await getAssociatedTokenAddress(web3, poolPubkey, mint);
          const poolInfo = await conn.getAccountInfo(poolAta);
          const amountBig = decimalToBigInt(payload.amount, decimals);
          const minBig = decimalToBigInt(payload.minStake || 0, decimals);
          if (amountBig < minBig) throw new Error('Amount below minimum stake');
          const instructions = [];
          if (!poolInfo) {
            instructions.push(buildCreateAtaInstruction(web3, wallet.publicKey, poolAta, poolPubkey, mint));
          }
          instructions.push(buildTransferInstruction(web3, ownerAta, poolAta, wallet.publicKey, amountBig));
          const tx = new web3.Transaction();
          instructions.forEach((ix) => tx.add(ix));
          tx.feePayer = wallet.publicKey;
          const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
          tx.recentBlockhash = blockhash;
          const result = await wallet.signAndSendTransaction(tx);
          const signature = result.signature || result;
          await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
          respond(id, {
            signature,
            amount: payload.amount,
            decimals,
            tokenType: payload.tokenType || 'SPL',
            mintAddress,
          });
          return;
        }
        respond(id, { ok: true });
      } catch (err) {
        respondError(id, err);
      }
    });
  }

})();
