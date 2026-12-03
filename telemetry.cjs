const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { subscribeSensors } = require('./bridge.cjs');

const systemDrive = /^[A-Z]:$/i.test(process.env.SystemDrive || '') ? process.env.SystemDrive + path.sep : path.parse(os.homedir()).root;
const nvidiaTool = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
const cpuName = os.cpus()[0]?.model.trim().replace(/\s+\d+-Core Processor$/i, '') || 'Процессор';
const totalRam = os.totalmem();

function command(executable, args) {
  return new Promise(resolve => {
    execFile(executable, args, { windowsHide: true, timeout: 3500 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
}

function sensor(data, key, unit, min = 0, max = Infinity) {
  const reading = data?.[key];
  return reading?.Unit === unit && Number.isFinite(reading.Value) && reading.Value >= min && reading.Value <= max
    ? reading.Value : null;
}

function readNvidia() {
  const fields = 'name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw,clocks.current.graphics';
  return command(nvidiaTool, [`--query-gpu=${fields}`, '--format=csv,noheader,nounits']).then(output => {
    if (!output) return null;
    const [name, ...values] = output.split(/\r?\n/, 1)[0].split(',').map(value => value.trim());
    if (!name || values.length !== 6) return null;
    const [temperature, load, used, total, power, clock] = values.map(value => value && Number.isFinite(Number(value)) ? Number(value) : null);
    return { name, temperature, load, used, total, power, clock, time: Date.now() };
  });
}

function cpuTimes() {
  return os.cpus().reduce(({ idle, total }, { times }) => ({
    idle: idle + times.idle,
    total: total + Object.values(times).reduce((sum, value) => sum + value, 0)
  }), { idle: 0, total: 0 });
}

function startTelemetry(onSample) {
  let snapshot;
  let gpu;
  let gpuName = 'Видеокарта';
  let drive;
  let previous = cpuTimes();
  let disconnect;
  let reconnect;
  let stopped = false;
  let pollingGpu = false;

  function connect() {
    disconnect = subscribeSensors(value => { snapshot = value; }, () => {
      snapshot = null;
      if (!stopped) reconnect = setTimeout(connect, 5000);
    });
  }

  async function pollGpu() {
    if (pollingGpu || (gpu && freshSensors() && Date.now() - gpu.time < 11_000)) return;
    pollingGpu = true;
    try {
      gpu = await readNvidia();
      if (gpu) gpuName = gpu.name;
    } finally {
      pollingGpu = false;
    }
  }

  async function pollDrive() {
    try {
      const info = await fs.statfs(systemDrive);
      if (info.blocks > 0) drive = {
        label: systemDrive.slice(0, 2),
        total: info.blocks * info.bsize,
        free: info.bavail * info.bsize
      };
    } catch {
      drive = null;
    }
  }

  function freshSensors() {
    return snapshot && Math.abs(Date.now() - snapshot.collectedAtMs) < 10_000 ? snapshot.data : null;
  }

  function sample() {
    const current = cpuTimes();
    const total = current.total - previous.total;
    const load = total > 0 ? Math.max(0, Math.min(100, 100 * (1 - (current.idle - previous.idle) / total))) : null;
    previous = current;
    const now = Date.now();
    const live = freshSensors();
    const displayGpu = gpu && now - gpu.time < 18_000 ? gpu : null;
    const ramUsed = Math.min(totalRam, Math.max(0, totalRam - os.freemem()));
    const cpuFan = live?.['Fan list']?.CPU1;
    onSample({
      cpu: {
        name: cpuName, load: sensor(live, 'CPU Usage', '%', 0, 100) ?? load,
        temperature: sensor(live, 'CPU Temperature', 'C', 1, 150),
        clock: sensor(live, 'CPU Clock', 'MHz', 1), power: sensor(live, 'CPU Power', 'W', 1),
        fan: Number.isFinite(cpuFan) && cpuFan >= 0 ? cpuFan : null
      },
      gpu: {
        name: gpuName,
        load: sensor(live, 'Gpu usage', '%', 0, 100) ?? displayGpu?.load ?? null,
        temperature: sensor(live, 'Gpu temperature', 'C', 1, 150) ?? displayGpu?.temperature ?? null,
        used: sensor(live, 'Gpu memory usage', 'MB') ?? displayGpu?.used ?? null,
        total: displayGpu?.total ?? null,
        clock: sensor(live, 'Gpu clock', 'MHz', 1) ?? displayGpu?.clock ?? null,
        power: sensor(live, 'Gpu power', 'W', 1) ?? displayGpu?.power ?? null
      },
      ram: {
        used: ramUsed, total: totalRam, load: 100 * ramUsed / totalRam,
        temperature: sensor(live, 'Memory Temp', 'C', 1, 150)
      },
      drive: drive ?? {},
      source: live ? 'DeepCool' : 'Windows',
      time: now
    });
  }

  connect();
  pollGpu();
  pollDrive();
  const timers = [setInterval(sample, 1000), setInterval(pollGpu, 4500), setInterval(pollDrive, 30_000)];
  return () => {
    stopped = true;
    clearTimeout(reconnect);
    disconnect?.();
    timers.forEach(clearInterval);
  };
}

module.exports = { startTelemetry };
