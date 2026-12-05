/**
 * PM2 process file (EC2 or any Node ≥ 22 host). See docs/deployment/DEPLOYMENT.md §5.2 (env vars: §4 and .env.example).
 *   npm ci && npm run build && pm2 start ecosystem.config.cjs && pm2 save
 * Every process reads .env.local (Next.js, the workers and the scheduler all load it) or the host environment;
 * never commit it.
 * The scheduler calls the app over HTTP (CRON_TARGET_URL) with CRON_SECRET; CRON_SCHEDULER_JOBS selects its jobs.
 */
const env = { NODE_ENV: "production" };

module.exports = {
  apps: [
    {
      name: "roby-web",
      script: "node_modules/.bin/next",
      // keepAliveTimeout above the load balancer's idle timeout (60 s on AWS ALB), M05-D37.
      args: "start --port 3000 --keepAliveTimeout 65000",
      env,
      max_memory_restart: "1500M",
    },
    {
      name: "roby-worker-tenders",
      script: "npm",
      args: "run worker:tenders",
      env,
      max_memory_restart: "1500M",
    },
    {
      name: "roby-worker-expenses-ocr",
      script: "npm",
      args: "run worker:expenses-ocr",
      env,
      max_memory_restart: "1500M",
    },
    {
      // M06: project photos (thumbnails, display JPEG, EXIF strip, HEIC) and voice transcription (MEDIA_PROCESSING_MODE=queue).
      name: "roby-worker-project-media",
      script: "npm",
      args: "run worker:project-media",
      env,
      max_memory_restart: "1500M",
    },
    {
      // KI-004 / M07-D15: quote and invoice emails with their PDF (PDF_RENDER_MODE=queue).
      name: "roby-worker-document-delivery",
      script: "npm",
      args: "run worker:document-delivery",
      env,
      max_memory_restart: "1000M",
    },
    {
      // M10/B4: Super Admin per-company data export (queue "company-export"; ZIP built in memory).
      name: "roby-worker-company-export",
      script: "npm",
      args: "run worker:company-export",
      env,
      max_memory_restart: "1500M",
    },
    {
      name: "roby-scheduler",
      script: "cron/reminders-scheduler.js",
      interpreter: "node",
      env,
      max_memory_restart: "200M",
    },
  ],
};
