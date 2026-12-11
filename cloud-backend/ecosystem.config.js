module.exports = {
  apps: [
    {
      name: 'nvaplayer-signage-backend',
      script: './dist/index.js',
      // SINGLE instance only — socket.io rooms, in-memory rate limiting and
      // caches are per-process. Cluster mode would split device connections
      // across workers and silently drop ~ (N-1)/N of commands. Scale
      // horizontally only after @socket.io/redis-adapter + sticky sessions
      // (see docs/SOCKET_SCALING.md).
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
      env_development: {
        NODE_ENV: 'development',
        PORT: 3000,
      },
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
    },
  ],
};
