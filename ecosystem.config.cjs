// بديل عن start.sh لمن يستخدم PM2:  pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'wa-telegram-linker',
      script: 'index.js',
      cwd: __dirname,
      node_args: '--max-old-space-size=384',
      autorestart: true,
      restart_delay: 4000,
      exp_backoff_restart_delay: 1000,
      min_uptime: '20s',
      max_restarts: 100000,
      kill_timeout: 20000,
      max_memory_restart: '450M',
      env: { NODE_ENV: 'production', LOG_LEVEL: 'info' },
    },
  ],
};
