const fs = require('fs');
const path = require('path');

const logsDir = path.join(__dirname, '../logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const logFilePath = path.join(logsDir, 'combined.log');
const errorLogFilePath = path.join(logsDir, 'error.log');

/**
 * Custom logger that writes to console and text files.
 */
class Logger {
  info(message, meta = {}) {
    this._log('INFO', message, meta);
  }

  warn(message, meta = {}) {
    this._log('WARN', message, meta);
  }

  error(message, meta = {}) {
    this._log('ERROR', message, meta);
  }

  _log(level, message, meta) {
    const timestamp = new Date().toISOString();
    const metaStr = Object.keys(meta).length ? ` | Meta: ${JSON.stringify(meta)}` : '';
    const formattedMsg = `[${timestamp}] [${level}] ${message}${metaStr}\n`;

    // 1. Output to standard console
    if (level === 'ERROR') {
      console.error(formattedMsg.trim());
      fs.appendFileSync(errorLogFilePath, formattedMsg, 'utf8');
    } else if (level === 'WARN') {
      console.warn(formattedMsg.trim());
    } else {
      console.log(formattedMsg.trim());
    }

    // 2. Append to combined log file
    try {
      fs.appendFileSync(logFilePath, formattedMsg, 'utf8');
    } catch (err) {
      console.error('Failed to write to log file:', err.message);
    }
  }
}

module.exports = new Logger();