// Routes de vérification de l'état du serveur
const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  const uptimeSeconds = process.uptime();
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);
  const seconds = Math.floor(uptimeSeconds % 60);
  const uptimeFormatted = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

  res.status(200).json({
    status: 'healthy',
    uptime: uptimeFormatted,
    uptime_seconds: uptimeSeconds,
    timestamp: new Date().toISOString()
  });
});

module.exports = router;