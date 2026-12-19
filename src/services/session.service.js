/**
 * Service managing user conversational sessions in memory.
 * Stores bounded conversation history and context isolated per WhatsApp sender ID.
 */
class SessionService {
  constructor() {
    // Map storing sessions. Key: WhatsApp Sender ID (string), Value: Session Object
    this.sessions = new Map();

    // Configurable session expiry time (default: 30 minutes in ms)
    const envTimeout = parseInt(process.env.SESSION_TIMEOUT_MS, 10);
    this.SESSION_TIMEOUT = Number.isInteger(envTimeout) && envTimeout > 0
      ? envTimeout
      : 30 * 60 * 1000;

    // Configurable max history entries per session (default: 10)
    const envMaxHistory = parseInt(process.env.SESSION_MAX_HISTORY, 10);
    this.MAX_HISTORY_LENGTH = Number.isInteger(envMaxHistory) && envMaxHistory > 0
      ? envMaxHistory
      : 10;

    // Upper bound on concurrent in-memory sessions to avoid unbounded memory growth
    const envMaxSessions = parseInt(process.env.SESSION_MAX_SESSIONS, 10);
    this.MAX_SESSIONS = Number.isInteger(envMaxSessions) && envMaxSessions > 0
      ? envMaxSessions
      : 1000;

    this.MAX_ENTRY_CHARS = 1500;
  }

  _maskSenderId(senderId) {
    if (!senderId || typeof senderId !== 'string') return '***';
    const trimmed = senderId.trim();
    if (trimmed.length <= 4) return '***';
    return `***${trimmed.slice(-4)}`;
  }

  _normalizeSenderId(senderId) {
    if (!senderId || typeof senderId !== 'string' || senderId.trim().length === 0) {
      throw new Error('Sender ID is required to get a session.');
    }
    return senderId.trim();
  }

  /**
   * Retrieves or creates an isolated conversation session for a given WhatsApp sender ID.
   * @param {string} phoneNumber - WhatsApp sender ID.
   * @returns {Object} Session details
   */
  getSession(phoneNumber) {
    const senderKey = this._normalizeSenderId(phoneNumber);
    const now = Date.now();

    // Garbage collect expired sessions first
    this._garbageCollect(now);

    let session = this.sessions.get(senderKey);

    if (!session) {
      // Evict oldest session if cache reaches MAX_SESSIONS
      if (this.sessions.size >= this.MAX_SESSIONS) {
        const oldestKey = this.sessions.keys().next().value;
        if (oldestKey !== undefined) {
          this.sessions.delete(oldestKey);
        }
      }

      session = {
        phoneNumber: senderKey,
        history: [], // Array of { role: 'user'|'model', content: string, timestamp: string }
        lastQuestion: null,
        lastQuery: null,
        lastRowCount: 0,
        lastActivity: now
      };
      this.sessions.set(senderKey, session);
      console.log(`🆕 [Session] Created new session (user=${this._maskSenderId(senderKey)})`);
    } else {
      const isInvalidOrExpired =
        !Number.isFinite(session.lastActivity) ||
        (now - session.lastActivity > this.SESSION_TIMEOUT);

      if (isInvalidOrExpired) {
        console.log(`⏰ [Session] Session expired; resetting (user=${this._maskSenderId(senderKey)})`);
        session.history = [];
        session.lastQuestion = null;
        session.lastQuery = null;
        session.lastRowCount = 0;
      } else if (!Array.isArray(session.history)) {
        // Recover cleanly from corrupted in-memory session fields
        session.history = [];
        session.lastQuestion = typeof session.lastQuestion === 'string' ? session.lastQuestion : null;
        session.lastQuery = typeof session.lastQuery === 'string' ? session.lastQuery : null;
        session.lastRowCount = Number.isInteger(session.lastRowCount) ? session.lastRowCount : 0;
      }
      session.lastActivity = now;
      // Refresh LRU insertion order so eviction removes the least-recently-active user
      this.sessions.delete(senderKey);
      this.sessions.set(senderKey, session);
    }

    return session;
  }

  /**
   * Adds a message entry to the user's conversational history, enforcing MAX_HISTORY_LENGTH.
   * @param {string} phoneNumber
   * @param {'user'|'model'|'assistant'} role
   * @param {string} content
   */
  addMessage(phoneNumber, role, content) {
    const session = this.getSession(phoneNumber);
    const safeRole = role === 'user' ? 'user' : 'model';
    const rawContent = typeof content === 'string' ? content.trim() : String(content ?? '').trim();
    if (!rawContent) {
      return;
    }

    const safeContent = rawContent.length > this.MAX_ENTRY_CHARS
      ? `${rawContent.slice(0, this.MAX_ENTRY_CHARS)}...`
      : rawContent;

    session.history.push({
      role: safeRole,
      content: safeContent,
      timestamp: new Date().toISOString()
    });

    if (safeRole === 'user') {
      session.lastQuestion = safeContent;
    }

    while (session.history.length > this.MAX_HISTORY_LENGTH) {
      session.history.shift();
    }

    session.lastActivity = Date.now();
  }

  /**
   * Stores metadata about the last executed SQL query (bounded, never storing secrets).
   * @param {string} phoneNumber
   * @param {string} sql
   * @param {Array<Object>} results
   */
  setLastSQLInfo(phoneNumber, sql, results) {
    const session = this.getSession(phoneNumber);
    session.lastQuery = typeof sql === 'string' ? sql.trim() : null;
    session.lastRowCount = Array.isArray(results) ? results.length : 0;
    session.lastActivity = Date.now();
  }

  /**
   * Returns a safe, isolated snapshot of the user's conversation context for LLM prompting.
   * Handles missing or expired sessions safely without throwing on malformed data.
   *
   * @param {string} phoneNumber
   * @returns {{ history: Array<{role: string, content: string}>, lastQuestion: string|null, lastQuery: string|null, lastRowCount: number }}
   */
  getConversationContext(phoneNumber) {
    if (!phoneNumber || typeof phoneNumber !== 'string' || phoneNumber.trim().length === 0) {
      return { history: [], lastQuestion: null, lastQuery: null, lastRowCount: 0 };
    }

    const session = this.getSession(phoneNumber);
    const safeHistory = Array.isArray(session.history)
      ? session.history
          .filter(entry => entry && typeof entry.content === 'string' && typeof entry.role === 'string')
          .map(entry => ({ role: entry.role, content: entry.content }))
      : [];

    return {
      history: safeHistory,
      lastQuestion: typeof session.lastQuestion === 'string' ? session.lastQuestion : null,
      lastQuery: typeof session.lastQuery === 'string' ? session.lastQuery : null,
      lastRowCount: Number.isInteger(session.lastRowCount) ? session.lastRowCount : 0
    };
  }

  /**
   * Clears conversational history for a user.
   * @param {string} phoneNumber
   */
  clearSession(phoneNumber) {
    if (!phoneNumber || typeof phoneNumber !== 'string') return;
    const senderKey = phoneNumber.trim();
    this.sessions.delete(senderKey);
    console.log(`🗑️ [Session] Cleared session (user=${this._maskSenderId(senderKey)})`);
  }

  /**
   * Removes expired sessions from memory and returns count removed.
   */
  cleanupExpiredSessions() {
    return this._garbageCollect(Date.now());
  }

  /**
   * Clears expired sessions from the in-memory map.
   */
  _garbageCollect(now = Date.now()) {
    let removed = 0;
    for (const [senderKey, session] of this.sessions.entries()) {
      if (
        !session ||
        typeof session.lastActivity !== 'number' ||
        !Number.isFinite(session.lastActivity) ||
        (now - session.lastActivity > this.SESSION_TIMEOUT)
      ) {
        this.sessions.delete(senderKey);
        removed++;
        console.log(`🧹 [Session] Garbage collector removed expired session (user=${this._maskSenderId(senderKey)})`);
      }
    }
    return removed;
  }
}

module.exports = new SessionService();
