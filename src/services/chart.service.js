
const fs = require('fs');
const path = require('path');
const axios = require('axios');

class ChartService {
  /**
   * Formate les résultats SQL en texte.
   */
  formatToText(rows) {
    if (!rows || rows.length === 0) {
      return 'Aucun résultat trouvé.';
    }

    return rows.map((row, index) => {
      const details = Object.entries(row)
        .map(([key, val]) => `${key}: ${val}`)
        .join(', ');

      return `${index + 1}. ${details}`;
    }).join('\n');
  }

  /**
   * Formate les résultats SQL en tableau ASCII.
   */
  formatToTable(rows) {
    if (!rows || rows.length === 0) {
      return 'Aucun résultat trouvé.';
    }

    const headers = Object.keys(rows[0]);
    const colWidths = {};

    headers.forEach(header => {
      colWidths[header] = header.length;
    });

    rows.forEach(row => {
      headers.forEach(header => {
        const valStr = String(row[header] ?? '');
        colWidths[header] = Math.max(
          colWidths[header],
          valStr.length
        );
      });
    });

    const separator = '+' +
      headers.map(header => '-'.repeat(colWidths[header] + 2)).join('+') +
      '+';

    const headerRow = '|' +
      headers.map(header =>
        ` ${header.padEnd(colWidths[header])} `
      ).join('|') +
      '|';

    const dataRows = rows.map(row =>
      '|' +
      headers.map(header => {
        const valStr = String(row[header] ?? '');
        return ` ${valStr.padEnd(colWidths[header])} `;
      }).join('|') +
      '|'
    ).join('\n');

    return [
      separator,
      headerRow,
      separator,
      dataRows,
      separator
    ].join('\n');
  }

  /**
   * Génère un graphique PNG à partir des données SQL.
   */
  async generateChartPNG(chartData, outputFileName = 'chart.png') {
    if (!chartData || typeof chartData !== 'object') {
      throw new Error('Les données du graphique sont absentes.');
    }

    const {
      title,
      type = 'bar',
      labels,
      data,
      datasetLabel,
      xAxisLabel,
      yAxisLabel
    } = chartData;

    // Vérifier les données avant l'appel à QuickChart.
    if (
      !title ||
      !Array.isArray(labels) ||
      !Array.isArray(data) ||
      labels.length < 2 ||
      labels.length !== data.length ||
      !data.every(value =>
        typeof value === 'number' && Number.isFinite(value)
      )
    ) {
      throw new Error('Les données du graphique sont invalides.');
    }

    if (!['bar', 'line', 'pie'].includes(type)) {
      throw new Error(`Type de graphique non pris en charge : ${type}`);
    }

    const chartConfig = {
      type,
      data: {
        labels,
        datasets: [{
          label: datasetLabel || title,
          data,
          backgroundColor: type === 'pie'
            ? [
              '#FF6384',
              '#36A2EB',
              '#FFCE56',
              '#4BC0C0',
              '#9966FF',
              '#FF9F40',
              '#8AC926'
            ]
            : type === 'line'
              ? 'rgba(54, 162, 235, 0.15)'
              : 'rgba(54, 162, 235, 0.65)',
          borderColor: '#36A2EB',
          borderWidth: 2,
          fill: type === 'line',
          lineTension: 0,
          pointRadius: 4,
          pointHoverRadius: 6
        }]
      },
     options: {
  responsive: true,
  title: {
    display: true,
    text: title
  },
  legend: {
    display: true,
    position: 'top'
  },
  scales: type === 'pie' ? {} : {
    xAxes: [{
      scaleLabel: {
        display: Boolean(xAxisLabel),
        labelString: xAxisLabel || ''
      }
    }],
    yAxes: [{
      ticks: {
        beginAtZero: true,
        min: 0
      },
      scaleLabel: {
        display: Boolean(yAxisLabel),
        labelString: yAxisLabel || ''
      }
    }]
  }
}
    };

    const url =
      `https://quickchart.io/chart?version=2&c=${encodeURIComponent(
        JSON.stringify(chartConfig)
      )}`;

    try {
      console.log(`📊 Génération du graphique : ${title}`);

      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 30000
      });

      const logsDir = path.join(__dirname, '../logs');

      if (!fs.existsSync(logsDir)) {
        fs.mkdirSync(logsDir, { recursive: true });
      }

      // Empêcher un chemin de sortie arbitraire.
      const safeFileName = path.basename(outputFileName);
      const filePath = path.join(logsDir, safeFileName);

      fs.writeFileSync(filePath, response.data);

      console.log(`✅ Graphique enregistré : ${filePath}`);

      return filePath;
    } catch (error) {
      console.error(
        '❌ Échec de génération du graphique :',
        error.message
      );

      throw new Error(
        `Échec de génération du graphique : ${error.message}`
      );
    }
  }
}

module.exports = new ChartService();
