'use strict';

/*
  docker.js — Docker generators.

  Seven Dockerfile generators, one for each kind of application, plus one
  Docker Compose generator:

    Python (Flask, FastAPI, script) · Django · Node.js · Static website ·
    Frontend build (React, Vue, Vite, Angular) · Go · Java (Spring Boot, Maven)
    · Docker Compose (app + database + cache)

  Rules every generator follows:
    - Every typed value is checked before it reaches the file, so a bad value
      shows an error instead of breaking the Dockerfile.
    - The container never runs as root. Ports below 1024 are refused, because
      a normal user may not open them.
    - Images carry a version tag, never "latest".
    - Dependencies are installed before the code is copied, so Docker's build
      cache works.
    - No password is ever typed here or written into a file. Compose reads
      passwords from a .env file that stays out of Git.
*/

/* Image tags live in ONE place. */
const DK_IMG = {
  python: (v) => `python:${v}-slim`,
  node: (v) => `node:${v}-alpine`,
  go: (v) => `golang:${v}-alpine`,
  mvn: (v) => `maven:3.9-eclipse-temurin-${v}`,
  jre: (v) => `eclipse-temurin:${v}-jre`,
  nginx: 'nginxinc/nginx-unprivileged:1.30-alpine',
  distroless: 'gcr.io/distroless/static-debian12:nonroot',
  alpine: 'alpine:3.25',
  postgres: 'postgres:17-alpine',
  mysql: 'mysql:8.4',
  mongo: 'mongo:8',
  redis: 'redis:7-alpine',
};

const DK_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const DK_PATH_RE = /^([A-Za-z0-9_][A-Za-z0-9._\/-]{0,79}|\.)$/;
const DK_HEALTH_RE = /^\/[A-Za-z0-9._\/-]{0,60}$/;
const DK_PYMOD_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*:[A-Za-z_][A-Za-z0-9_]*$/;
const DK_PYFILE_RE = /^[A-Za-z0-9_][A-Za-z0-9_\/-]{0,60}\.py$/;
const DK_JSFILE_RE = /^[A-Za-z0-9_][A-Za-z0-9._\/-]{0,60}\.(c|m)?js$/;
const DK_CMD_RE = /^[A-Za-z0-9 ._\/:=@%+,~-]{1,80}$/;
const DK_URL_RE = /^https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]{0,60}(:\d{2,5})?$/;
const DK_ENV_RE = /^[A-Z][A-Z0-9_]{0,40}$/;
const DK_MOD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,40}$/;
const DK_DB_RE = /^[a-z][a-z0-9_]{0,30}$/;
const DK_GOPKG_RE = /^(\.|\.\/[A-Za-z0-9._\/-]{1,60})$/;

const dkNoDots = (p) => !p.split('/').includes('..');
const dkPathOk = (p) => DK_PATH_RE.test(p) && dkNoDots(p);
const dkPortOk = (s) => /^\d{4,5}$/.test(s.trim()) && Number(s) >= 1024 && Number(s) <= 65535;
const PORT_MSG = 'Use a number from 1024 to 65535. A container that runs as a normal user cannot open ports below 1024.';

function dkFile() {
  const lines = [];
  const add = (t, n = null) => lines.push({ t, n });
  return { lines, add };
}

const dkVer = (id, label, options, def, hint) => ({ id, type: 'select', label, options, default: def, hint });

/* ---------- .dockerignore ---------- */

function dkIgnore(extra) {
  const { lines, add } = dkFile();
  add('# Files Docker must NOT send to the build.', 'The "build context" is everything Docker uploads before building. This list keeps it small and keeps secrets out of the image.');
  add('.git', 'Your whole history. Large, and not needed inside the image.');
  add('.gitignore');
  add('.env', 'Your real passwords. They must never be copied into an image.');
  add('.env.*');
  add('!.env.example', 'The ! means "keep this one": an example with no real secrets.');
  add('Dockerfile', 'Docker does not need to copy itself into the image.');
  add('.dockerignore');
  add('docker-compose.yml');
  add('compose.yaml');
  add('*.md');
  add('.vscode');
  add('.idea');
  add('*.log');
  for (const [t, n] of extra) add(t, n);
  return { path: '.dockerignore', label: '.dockerignore', lines };
}

/* ---------- the steps shown under every generator ---------- */

const DK_WHERE =
  'Run these in a terminal on a machine that has Docker installed: your laptop, or a Linux VM (VM console or SSH). Save the downloaded files in the top folder of your project, next to your code. If your project lives on a VM, write the files in Notepad on your PC and copy them over with SCP, for example: scp Dockerfile user@vm-address:~/myproject/. Check Docker works first with: docker version.';

function dkRun(name, port, extraCmds, extraFlags) {
  return {
    where: DK_WHERE,
    commands: [
      { cmd: `docker build -t ${name} .`, what: 'Builds the image from the Dockerfile in this folder and names it. The first build is slow. Later builds reuse the cache and take seconds.' },
      { cmd: `docker run -d --name ${name} -p ${port}:${port} ${name}`, what: 'Starts a container from the image, in the background. The app can then be reached on port ' + port + ' of this machine.' },
      { cmd: `curl http://localhost:${port}`, what: 'Asks the running app for a page. If you see your app’s reply, it works. (On a VM without a browser, curl is the way to check.)' },
      { cmd: `docker logs ${name}`, what: 'Prints what the app wrote. This is the first place to look when something is wrong.' },
      { cmd: `docker stop ${name} && docker rm ${name}`, what: 'Stops the container, then removes it so the name can be used again.' },
      ...(extraCmds || []),
    ],
    flags: [
      { flag: 'docker build', meaning: 'Make an image from a Dockerfile.' },
      { flag: '-t NAME', meaning: 'Tag: the name you give the image, so you can start it by name.' },
      { flag: '.', meaning: 'The build context: the folder Docker reads. The dot means "this folder".' },
      { flag: 'docker run', meaning: 'Start a container from an image.' },
      { flag: '-d', meaning: 'Detached: run in the background and give the terminal back.' },
      { flag: '--name NAME', meaning: 'A name for the container, so docker logs and docker stop can find it.' },
      { flag: '-p HOST:CONTAINER', meaning: 'Publish a port: connect HOST port on this machine to CONTAINER port inside it.' },
      { flag: 'docker logs', meaning: 'Show the output of a container.' },
      { flag: 'docker stop / rm', meaning: 'Stop a container; remove a stopped one.' },
      ...(extraFlags || []),
    ],
  };
}

/* ---------- shared fields ---------- */

const dkNameField = (def) => ({ id: 'image', type: 'text', label: 'Name for your image', hint: 'Lowercase letters, digits and . _ - only. Used in the commands shown under the files.', default: def });
const dkPortField = (def, hint) => ({ id: 'port', type: 'text', label: 'Port the app listens on', hint: hint || 'The port your app opens inside the container. 1024 or higher.', default: def });
const dkHealthFields = (def, defOn) => [
  { id: 'health', type: 'check', label: 'Add a health check', default: defOn, hint: 'Docker asks the app "are you alive?" every 30 seconds, and shows healthy or unhealthy in docker ps.' },
  { id: 'healthPath', type: 'text', label: 'Health check address', hint: 'A path your app answers with a success code, such as /health. It must exist, or the container shows unhealthy.', default: def, showIf: { field: 'health', in: [true] } },
];

function dkCommon(v, e) {
  if (!DK_NAME_RE.test(v.image.trim())) e.image = 'Use lowercase letters, digits and . _ - only, starting with a letter or digit.';
  if (!dkPortOk(v.port)) e.port = PORT_MSG;
  if (v.health && !DK_HEALTH_RE.test(v.healthPath.trim())) e.healthPath = 'Start with / and use letters, digits and . _ / - only. For example /health.';
}

const dkHealthNote = 'Every 30 seconds Docker runs this command inside the container. Exit code 0 means healthy; anything else counts as a failure. After 3 failures the container shows "unhealthy".';
const HC_OPTS = 'HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3';

/* =====================================================================
   1. Python
   ===================================================================== */

const dkPython = {
  id: 'python',
  label: 'Python',
  ready: true,
  title: 'Python app',
  intro: 'A Dockerfile for a Flask or FastAPI app, or a plain Python script. It installs your packages in a separate build stage, so the final image stays small, and runs as a normal user.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        dkNameField('myapp'),
        dkVer('pyV', 'Python version', [['3.12', '3.12'], ['3.13', '3.13'], ['3.14', '3.14']], '3.13'),
        { id: 'framework', type: 'select', label: 'What kind of app is it?', options: [['flask', 'Flask (served by gunicorn)'], ['fastapi', 'FastAPI (served by uvicorn)'], ['script', 'A plain script (python file.py)']], default: 'flask' },
        { id: 'module', type: 'text', label: 'Where the app object is', hint: 'File name without .py, a colon, then the variable. For example app:app means "the variable app in app.py".', default: 'app:app', showIf: { field: 'framework', in: ['flask', 'fastapi'] } },
        { id: 'script', type: 'text', label: 'Script to run', hint: 'A .py file in your project, such as main.py.', default: 'main.py', showIf: { field: 'framework', in: ['script'] } },
        dkPortField('8000'),
      ],
    },
    {
      legend: 'Packages',
      fields: [
        { id: 'req', type: 'text', label: 'Requirements file', hint: 'The file that lists your packages. Create it with: pip freeze > requirements.txt', default: 'requirements.txt' },
        { id: 'pg', type: 'check', label: 'I use PostgreSQL through psycopg2', default: false, hint: 'Adds the system library psycopg2 needs. (psycopg2-binary does not need this.)' },
      ],
    },
    {
      legend: 'Health',
      optional: true,
      fields: [...dkHealthFields('/health', false)],
    },
  ],

  validate(v) {
    const e = {};
    dkCommon(v, e);
    if ((v.framework === 'flask' || v.framework === 'fastapi') && !DK_PYMOD_RE.test(v.module.trim())) e.module = 'Write it as file:variable, for example app:app or main:app.';
    if (v.framework === 'script' && !(DK_PYFILE_RE.test(v.script.trim()) && dkNoDots(v.script.trim()))) e.script = 'Write a .py file name, such as main.py. Letters, digits and . _ / - only.';
    if (!(dkPathOk(v.req.trim()) && v.req.trim() !== '.')) e.req = 'Write a file name such as requirements.txt.';
    return e;
  },

  build(v) {
    const img = DK_IMG.python(v.pyV);
    const port = v.port.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    add('# ---- Stage 1: build. Packages are installed here, then only the result is kept. ----');
    add(`FROM ${img} AS builder`, 'Start from an official image that has Python. "slim" is the small Debian-based one. AS builder names this stage.');
    add('ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1', 'pip will not keep its download cache. That cache is useless inside an image and only makes it bigger.');
    if (v.pg) {
      add('RUN apt-get update \\', 'apt-get is Debian’s package installer. "update" refreshes its list first.');
      add('    && apt-get install -y --no-install-recommends gcc libpq-dev \\', '-y answers "yes" automatically. --no-install-recommends skips optional extras. gcc and libpq-dev are needed to compile psycopg2.');
      add('    && rm -rf /var/lib/apt/lists/*', 'Delete the package lists afterwards, so they do not stay in the image.');
    }
    add('RUN python -m venv /opt/venv', 'Make a virtual environment in /opt/venv. All packages go in this one folder, which is easy to copy to the next stage.');
    add('ENV PATH="/opt/venv/bin:$PATH"', 'Put the venv first on PATH, so "pip" and "python" mean the venv’s own.');
    add('WORKDIR /app', 'The folder where the next commands run. Docker creates it.');
    add(`COPY ${v.req.trim()} .`, 'Copy ONLY the requirements file first. Docker caches each step, and this step changes rarely.');
    add(`RUN pip install -r ${v.req.trim()}`, 'Install the packages. This step is skipped (cached) when the requirements file has not changed, which saves minutes on every rebuild.');
    if (v.framework === 'flask') add('RUN pip install gunicorn', 'gunicorn is the production web server for Flask. Delete this line if gunicorn is already in your requirements.');
    if (v.framework === 'fastapi') add('RUN pip install "uvicorn[standard]"', 'uvicorn is the server for FastAPI. Delete this line if it is already in your requirements.');
    add('');
    add('# ---- Stage 2: the image that actually runs. ----');
    add(`FROM ${img}`, 'A fresh, clean image. Nothing from stage 1 is here except what we copy in below.');
    add('ENV PYTHONDONTWRITEBYTECODE=1 \\', 'Do not write .pyc files. They are useless in a container.');
    add('    PYTHONUNBUFFERED=1 \\', 'Print output at once instead of holding it back. Without this, docker logs can look empty for a long time.');
    add('    PATH="/opt/venv/bin:$PATH"', 'Same PATH trick, so the final image uses the venv.');
    if (v.pg) {
      add('RUN apt-get update \\');
      add('    && apt-get install -y --no-install-recommends libpq5 \\', 'libpq5 is the small runtime library psycopg2 needs. The compiler stays behind in stage 1.');
      add('    && rm -rf /var/lib/apt/lists/*');
    }
    add('RUN useradd --create-home --uid 10001 appuser', 'Make a normal user. Running as root inside a container is risky: a bug in your app would give an attacker root.');
    add('WORKDIR /app');
    add('COPY --from=builder /opt/venv /opt/venv', 'Bring the finished venv across from stage 1.');
    add('COPY --chown=appuser:appuser . .', 'Now copy your code. --chown makes the new user the owner. It comes AFTER the packages, so a code change does not redo pip install.');
    add('USER appuser', 'From here on, everything runs as the normal user.');
    add(`EXPOSE ${port}`, 'Documentation only: says which port the app uses. It does not open anything. -p does that at run time.');
    if (v.health) {
      add(`${HC_OPTS} \\`, dkHealthNote);
      add(`  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:${port}${v.healthPath.trim()}')"]`, 'Python itself makes the request, so no curl is needed in the image.');
    }
    if (v.framework === 'flask') add(`CMD ["gunicorn", "--bind", "0.0.0.0:${port}", "--workers", "2", "${v.module.trim()}"]`, '0.0.0.0 means "accept connections from outside the container". With 127.0.0.1 the app would be unreachable. The square-bracket form runs the program directly, so it receives stop signals correctly.');
    else if (v.framework === 'fastapi') add(`CMD ["uvicorn", "${v.module.trim()}", "--host", "0.0.0.0", "--port", "${port}"]`, '--host 0.0.0.0 makes the app reachable from outside the container.');
    else add(`CMD ["python", "${v.script.trim()}"]`, 'The command the container runs. If it ends, the container stops. Your script should keep running, for example a web server or a loop.');
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      dkIgnore([['__pycache__', 'Compiled Python files.'], ['*.pyc'], ['venv', 'Your local virtual environment. The image makes its own.'], ['.venv'], ['.pytest_cache']]),
    ];
  },

  zipName: () => 'docker-python.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' The Dockerfile expects your requirements file and your code in the same folder.';
    return r;
  },
};

/* =====================================================================
   2. Django
   ===================================================================== */

const dkDjango = {
  id: 'django',
  label: 'Django',
  ready: true,
  title: 'Django app',
  intro: 'A Dockerfile for a Django project served by gunicorn. Static files are collected at build time and served by WhiteNoise, so you need no separate web server to start.',

  groups: [
    {
      legend: 'Your project',
      fields: [
        dkNameField('mysite'),
        dkVer('pyV', 'Python version', [['3.12', '3.12'], ['3.13', '3.13'], ['3.14', '3.14']], '3.13'),
        { id: 'project', type: 'text', label: 'Django project name', hint: 'The folder that holds settings.py and wsgi.py (the one next to manage.py is NOT it). For example mysite.', default: 'mysite' },
        dkPortField('8000'),
        { id: 'req', type: 'text', label: 'Requirements file', default: 'requirements.txt', hint: 'Must list Django, gunicorn and (below) whitenoise.' },
      ],
    },
    {
      legend: 'Settings',
      fields: [
        { id: 'static', type: 'check', label: 'Collect static files during the build (WhiteNoise)', default: true, hint: 'Runs collectstatic once while building, so CSS and JavaScript are already inside the image.' },
        { id: 'keyVar', type: 'text', label: 'Name of the secret-key environment variable', hint: 'The variable your settings.py reads SECRET_KEY from, for example DJANGO_SECRET_KEY. Its value is NEVER put in the image.', default: 'DJANGO_SECRET_KEY', showIf: { field: 'static', in: [true] } },
        { id: 'pg', type: 'check', label: 'I use PostgreSQL through psycopg2', default: false },
      ],
    },
    {
      legend: 'Health',
      optional: true,
      fields: [...dkHealthFields('/health/', false)],
    },
  ],

  validate(v) {
    const e = {};
    dkCommon(v, e);
    if (!DK_MOD_RE.test(v.project.trim())) e.project = 'Use letters, digits and _ only, such as mysite.';
    if (!(dkPathOk(v.req.trim()) && v.req.trim() !== '.')) e.req = 'Write a file name such as requirements.txt.';
    if (v.static && !DK_ENV_RE.test(v.keyVar.trim())) e.keyVar = 'Use capital letters, digits and _ only, such as DJANGO_SECRET_KEY.';
    return e;
  },

  build(v) {
    const img = DK_IMG.python(v.pyV);
    const port = v.port.trim();
    const proj = v.project.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    add('# ---- Stage 1: build. ----');
    add(`FROM ${img} AS builder`, 'An official image with Python. AS builder names this stage.');
    add('ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1', 'pip will not keep a download cache inside the image.');
    if (v.pg) {
      add('RUN apt-get update \\');
      add('    && apt-get install -y --no-install-recommends gcc libpq-dev \\', 'Needed to compile psycopg2. They stay in this stage and do not reach the final image.');
      add('    && rm -rf /var/lib/apt/lists/*', 'Remove the package lists, so the image stays small.');
    }
    add('RUN python -m venv /opt/venv', 'All packages go into one folder that is easy to copy to the next stage.');
    add('ENV PATH="/opt/venv/bin:$PATH"', 'Make "pip" and "python" mean the venv’s own.');
    add('WORKDIR /app');
    add(`COPY ${v.req.trim()} .`, 'Copy only the requirements first, so this step is cached until they change.');
    add(`RUN pip install -r ${v.req.trim()}`, 'Install Django and the rest.');
    add('');
    add('# ---- Stage 2: the image that runs. ----');
    add(`FROM ${img}`, 'A fresh image. Only what we copy in below comes with us.');
    add('ENV PYTHONDONTWRITEBYTECODE=1 \\', 'No .pyc files.');
    add('    PYTHONUNBUFFERED=1 \\', 'Logs appear at once in docker logs.');
    add('    PATH="/opt/venv/bin:$PATH"');
    if (v.pg) {
      add('RUN apt-get update \\');
      add('    && apt-get install -y --no-install-recommends libpq5 \\', 'The small runtime library for psycopg2.');
      add('    && rm -rf /var/lib/apt/lists/*');
    }
    add('RUN useradd --create-home --uid 10001 appuser', 'A normal user. Django should not run as root.');
    add('WORKDIR /app');
    add('COPY --from=builder /opt/venv /opt/venv', 'Bring the installed packages across.');
    add('COPY --chown=appuser:appuser . .', 'Your code, copied last so a code change does not redo pip install.');
    if (v.static) {
      add(`RUN ${v.keyVar.trim()}=build-only-not-a-real-secret python manage.py collectstatic --noinput`, 'Gathers all CSS/JS into STATIC_ROOT. Django wants a secret key just to start, so a throw-away one is given for this single command. It is not saved in the image, and it is not your real key.');
    }
    add('USER appuser', 'Run as the normal user from here on.');
    add(`EXPOSE ${port}`, 'Documentation only. -p opens the port at run time.');
    if (v.health) {
      add(`${HC_OPTS} \\`, dkHealthNote);
      add(`  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:${port}${v.healthPath.trim()}')"]`, 'Python makes the request, so no curl is needed. Django must list the host in ALLOWED_HOSTS, or this fails with a 400.');
    }
    add(`CMD ["gunicorn", "--bind", "0.0.0.0:${port}", "--workers", "3", "${proj}.wsgi:application"]`, `gunicorn runs the WSGI app found in ${proj}/wsgi.py. 0.0.0.0 makes it reachable from outside the container. Do not use "manage.py runserver" in production.`);
    const ignore = [['__pycache__', 'Compiled Python files.'], ['*.pyc'], ['venv'], ['.venv'], ['db.sqlite3', 'Your local test database. It does not belong in an image.'], ['media', 'Files users uploaded while testing.'], ['staticfiles', 'Rebuilt inside the image by collectstatic.']];
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      dkIgnore(ignore),
    ];
  },

  zipName: () => 'docker-django.zip',

  run(v) {
    const n = v.image.trim();
    const r = dkRun(n, v.port.trim(), [
      { cmd: `docker run --rm --env-file .env ${n} python manage.py migrate`, what: 'Creates or updates the database tables. Run it once after each new version that changes models. It is a separate command, not part of the start-up, so two copies of the app never migrate at the same time.' },
    ], [
      { flag: '--env-file .env', meaning: 'Load settings (SECRET_KEY, DATABASE_URL, ALLOWED_HOSTS...) from a file. The password never appears in the command.' },
      { flag: '--rm', meaning: 'Remove the container when it finishes. Good for one-off commands.' },
    ]);
    r.where += ' Your settings.py should read SECRET_KEY, DEBUG and ALLOWED_HOSTS from environment variables. The values go in a .env file that stays out of Git.';
    return r;
  },
};

/* =====================================================================
   3. Node.js
   ===================================================================== */

const dkNode = {
  id: 'node',
  label: 'Node.js',
  ready: true,
  title: 'Node.js app',
  intro: 'A Dockerfile for an Express, Fastify, NestJS or any Node.js server. It installs only the packages you need to run, and runs as the built-in "node" user.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        dkNameField('mynodeapp'),
        dkVer('nodeV', 'Node.js version', [['22', '22 (maintenance LTS)'], ['24', '24 (LTS)'], ['26', '26 (current LTS)']], '24'),
        { id: 'mode', type: 'select', label: 'How is it started?', options: [['plain', 'Run the files as they are (node server.js)'], ['build', 'Build first, then run the output (TypeScript, NestJS)']], default: 'plain' },
        { id: 'entry', type: 'text', label: 'File that starts the app', hint: 'For a build, the file inside the dist folder, such as dist/main.js.', default: 'server.js' },
        { id: 'buildCmd', type: 'text', label: 'Build command', hint: 'Usually npm run build. It must put the result in a folder named dist, which is where TypeScript and NestJS put it.', default: 'npm run build', showIf: { field: 'mode', in: ['build'] } },
        dkPortField('3000'),
      ],
    },
    {
      legend: 'Health',
      optional: true,
      fields: [...dkHealthFields('/health', false)],
    },
  ],

  validate(v) {
    const e = {};
    dkCommon(v, e);
    if (!(DK_JSFILE_RE.test(v.entry.trim()) && dkNoDots(v.entry.trim()))) e.entry = 'Write a .js file such as server.js or dist/main.js. Letters, digits and . _ / - only.';
    if (v.mode === 'build' && !DK_CMD_RE.test(v.buildCmd.trim())) e.buildCmd = 'Use letters, digits, spaces and . _ / : = @ % + , ~ - only. For example npm run build.';
    return e;
  },

  build(v) {
    const img = DK_IMG.node(v.nodeV);
    const port = v.port.trim();
    const build = v.mode === 'build';
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    if (build) {
      add('# ---- Stage 1: build the app (needs the dev packages too). ----');
      add(`FROM ${img} AS build`, 'An official Node image. "alpine" is the very small Linux. AS build names this stage.');
      add('WORKDIR /app', 'The folder where the next commands run.');
      add('COPY package.json package-lock.json ./', 'Copy only the package lists first, so the next step is cached until they change.');
      add('RUN npm ci', 'Install exactly what package-lock.json says, dev packages included, because the build needs them.');
      add('COPY . .', 'Now your code.');
      add(`RUN ${v.buildCmd.trim()}`, 'Compile the app (for example TypeScript into JavaScript).');
      add('');
    }
    add(`# ---- ${build ? 'Stage 2' : 'Stage 1'}: install only the packages needed to run. ----`);
    add(`FROM ${img} AS deps`, 'A separate stage, so dev packages never reach the final image.');
    add('WORKDIR /app');
    add('COPY package.json package-lock.json ./', 'Only the package lists.');
    add('RUN npm ci --omit=dev && npm cache clean --force', '--omit=dev skips test tools and compilers. Cleaning the cache keeps the image small.');
    add('');
    add(`# ---- ${build ? 'Stage 3' : 'Stage 2'}: the image that runs. ----`);
    add(`FROM ${img}`, 'A fresh image. Nothing from the earlier stages is here except what we copy in.');
    add('ENV NODE_ENV=production', 'Many libraries (Express for one) run faster and show fewer details in errors when this is set.');
    add('WORKDIR /app');
    add('COPY --from=deps --chown=node:node /app/node_modules ./node_modules', 'The run-time packages. "node" is a normal user that the Node image already has.');
    if (build) {
      add('COPY --from=build --chown=node:node /app/dist ./dist', 'The compiled app from the build stage.');
      add('COPY --chown=node:node package.json ./', 'Some apps read package.json (for the version, for example).');
    } else {
      add('COPY --chown=node:node . .', 'Your code. It comes after the packages, so a code change does not redo npm ci.');
    }
    add('USER node', 'Run as the normal user, not root.');
    add(`EXPOSE ${port}`, 'Documentation only: the app’s port. -p opens it at run time.');
    if (v.health) {
      add(`${HC_OPTS} \\`, dkHealthNote);
      add(`  CMD ["node", "-e", "fetch('http://127.0.0.1:${port}${v.healthPath.trim()}').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]`, 'Node itself makes the request (fetch is built in), so no curl is needed.');
    }
    add(`CMD ["node", "${v.entry.trim()}"]`, 'The command the container runs. The square-bracket form starts node directly, so it gets stop signals. Your app must listen on 0.0.0.0 (not only localhost) to be reachable.');
    const ignore = [['node_modules', 'Packages are installed fresh inside the image. Copying your own would bring the wrong platform’s files.'], ['npm-debug.log'], ['coverage'], ['dist', 'Rebuilt inside the image.']];
    if (!build) ignore.pop();
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      dkIgnore(ignore),
    ];
  },

  zipName: () => 'docker-nodejs.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' The Dockerfile uses npm ci, so your project must contain package-lock.json (npm install creates it). Your app must listen on 0.0.0.0, and on the port above.';
    return r;
  },
};

/* =====================================================================
   4 & 5. nginx pieces, shared by Static website and Frontend build
   ===================================================================== */

function nginxConf(v, spa, cacheLong) {
  const { lines, add } = dkFile();
  add('# nginx settings for your site. Docker puts this file at /etc/nginx/conf.d/default.conf', 'nginx reads every .conf file in that folder. This one replaces the default.');
  add('server {', 'One website.');
  add(`    listen ${v.port.trim()};`, 'The port nginx listens on inside the container. It matches EXPOSE in the Dockerfile.');
  add('    server_name _;', '"_" means "any name". Fine behind Docker or a load balancer.');
  add('    root /usr/share/nginx/html;', 'The folder with your files. The Dockerfile copies the site here.');
  add('    index index.html;', 'The file shown for a folder address, such as /.');
  if (v.gzip) {
    add('');
    add('    gzip on;', 'Compress text before sending. Pages download faster.');
    add('    gzip_types text/plain text/css application/javascript application/json image/svg+xml;', 'Which kinds of file to compress. HTML is always included. Photos are already compressed, so they are left out.');
    add('    gzip_min_length 1024;', 'Do not bother compressing tiny files.');
  }
  if (v.headers) {
    add('');
    add('    add_header X-Content-Type-Options "nosniff" always;', 'Stops browsers from guessing a file’s type, a trick used in attacks.');
    add('    add_header X-Frame-Options "SAMEORIGIN" always;', 'Other websites cannot show your page inside a frame, which blocks "clickjacking".');
    add('    add_header Referrer-Policy "strict-origin-when-cross-origin" always;', 'Tells browsers not to leak full page addresses to other sites.');
    add('    server_tokens off;', 'Hides the nginx version number from visitors.');
  }
  if (v.cache) {
    add('');
    add('    location ~* \\.(?:css|js|woff2?|png|jpe?g|gif|svg|ico|webp)$ {', 'For files with these endings (the ~* means "match this pattern, ignoring capitals").');
    add(cacheLong ? '        expires 1y;' : '        expires 7d;', cacheLong ? 'Browsers may keep them for a year. Safe, because build tools put a hash in the file name (app.3fa9c1.js), so a new version has a new name.' : 'Browsers keep them for a week, so repeat visits are faster. If you change a file, visitors may see the old one for up to a week.');
    add('        try_files $uri =404;', 'Send the file if it exists, otherwise a 404. Without this, a missing script would return index.html and the browser would try to run HTML as JavaScript.');
    add('    }');
  }
  if (v.apiProxy) {
    add('');
    add('    location /api/ {', 'Any address that starts with /api/ goes to your back-end instead of to a file.');
    add(`        proxy_pass ${v.apiUrl.trim()};`, 'Where to forward the request. With no path after the address, /api/users is passed on as /api/users. Use the Compose service name as the host name.');
    add('        proxy_set_header Host $host;', 'Pass on the name the visitor typed.');
    add('        proxy_set_header X-Real-IP $remote_addr;', 'Tell the back-end the visitor’s real address, not nginx’s.');
    add('        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;', 'The chain of addresses the request came through.');
    add('        proxy_set_header X-Forwarded-Proto $scheme;', 'Whether the visitor used http or https.');
    add('    }');
  }
  add('');
  add('    location / {', 'Every other address.');
  add(spa ? '        try_files $uri $uri/ /index.html;' : '        try_files $uri $uri/ =404;', spa ? 'Send the file if it exists. If not, send index.html and let the app’s own router decide. Without this, refreshing the page at /about gives a 404.' : 'Send the file or folder if it exists, otherwise a 404 page.');
  add('    }');
  add('}');
  return { path: 'nginx.conf', label: 'nginx.conf', lines };
}

const nginxFields = (defSpa, defCache) => [
  { id: 'spa', type: 'check', label: 'Single-page app (send unknown addresses to index.html)', default: defSpa, hint: 'Turn on for React, Vue, Angular. Leave off for an ordinary website with several .html pages.' },
  { id: 'gzip', type: 'check', label: 'Compress text files (gzip)', default: true },
  { id: 'headers', type: 'check', label: 'Add basic security headers', default: true },
  { id: 'cache', type: 'check', label: 'Let browsers keep images, CSS and scripts', default: defCache },
];

const nginxHealth = (port) => [
  `${HC_OPTS} \\`,
  `  CMD ["wget", "--spider", "-q", "http://127.0.0.1:${port}/"]`,
];

/* =====================================================================
   4. Static website
   ===================================================================== */

const dkStatic = {
  id: 'static',
  label: 'Static website',
  ready: true,
  title: 'Static website',
  intro: 'Serve plain HTML, CSS and JavaScript with nginx. The image is tiny, starts instantly and runs as a normal user. You also get an nginx.conf with every line explained.',

  groups: [
    {
      legend: 'Your site',
      fields: [
        dkNameField('mysite-web'),
        { id: 'folder', type: 'text', label: 'Folder that holds your site', hint: 'The folder with index.html, such as public. Write a single dot (.) if index.html is in the top folder.', default: 'public' },
        dkPortField('8080', 'Where nginx listens inside the container. 8080 is the usual choice for a non-root nginx.'),
      ],
    },
    {
      legend: 'nginx',
      fields: [...nginxFields(false, true)],
    },
  ],

  validate(v) {
    const e = {};
    if (!DK_NAME_RE.test(v.image.trim())) e.image = 'Use lowercase letters, digits and . _ - only, starting with a letter or digit.';
    if (!dkPortOk(v.port)) e.port = PORT_MSG;
    if (!dkPathOk(v.folder.trim())) e.folder = 'Write a folder such as public, or a single dot. Letters, digits and . _ / - only, no .. and no leading slash.';
    return e;
  },

  build(v) {
    const port = v.port.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add(`FROM ${DK_IMG.nginx}`, 'nginx is a fast web server. This "unprivileged" version of the official image runs as a normal user (not root) from the start.');
    add('COPY nginx.conf /etc/nginx/conf.d/default.conf', 'Use the nginx.conf that comes with this Dockerfile, in place of the default one.');
    add(`COPY ${v.folder.trim()} /usr/share/nginx/html`, 'Copy your site into the folder nginx serves files from.');
    add('USER nginx', 'Already the default in this image. Written out so it is clear the container does not run as root.');
    add(`EXPOSE ${port}`, 'Documentation only: the port nginx uses. -p opens it at run time.');
    const hc = nginxHealth(port);
    add(hc[0], dkHealthNote);
    add(hc[1], 'wget comes with the Alpine system inside the image. --spider asks for the page without saving it, and -q keeps it quiet. A failure makes wget exit with an error.');
    add('# nginx stays in the foreground and starts by itself: the base image already has the right CMD.', 'No CMD needed. The base image already starts nginx correctly.');
    const ignore = [];
    if (v.folder.trim() === '.') ignore.push(['node_modules'], ['nginx.conf', 'It is copied to a different place, not into the site.']);
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      nginxConf(v, v.spa, false),
      dkIgnore(ignore),
    ];
  },

  zipName: () => 'docker-static-site.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' Open http://localhost:' + v.port.trim() + ' in a browser on the same machine. On a VM with no browser, use the curl command.';
    return r;
  },
};

/* =====================================================================
   5. Frontend build (React, Vue, Vite, Angular)
   ===================================================================== */

const dkFrontend = {
  id: 'frontend',
  label: 'Frontend build',
  ready: true,
  title: 'Frontend build (React, Vue, Vite, Angular)',
  intro: 'Build your front-end with Node in the first stage, then serve only the finished files with nginx in the second. The final image holds no Node and no source code.',

  groups: [
    {
      legend: 'Your project',
      fields: [
        dkNameField('myfrontend'),
        dkVer('nodeV', 'Node.js version (for the build)', [['22', '22 (maintenance LTS)'], ['24', '24 (LTS)'], ['26', '26 (current LTS)']], '24'),
        { id: 'buildCmd', type: 'text', label: 'Build command', hint: 'Usually npm run build.', default: 'npm run build' },
        { id: 'outDir', type: 'text', label: 'Folder the build creates', hint: 'Vite and Vue: dist. Create React App: build. Angular: dist/your-app/browser.', default: 'dist' },
        dkPortField('8080', 'Where nginx listens inside the container.'),
      ],
    },
    {
      legend: 'nginx',
      fields: [
        ...nginxFields(true, true),
        { id: 'apiProxy', type: 'check', label: 'Forward /api/ to a back-end', default: false, hint: 'Useful with Docker Compose: the browser talks to nginx only, and nginx passes /api/ requests to your back-end.' },
        { id: 'apiUrl', type: 'text', label: 'Back-end address', hint: 'http://service-name:port. With Compose, the service name is the host name, for example http://backend:3000.', default: 'http://backend:3000', showIf: { field: 'apiProxy', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!DK_NAME_RE.test(v.image.trim())) e.image = 'Use lowercase letters, digits and . _ - only, starting with a letter or digit.';
    if (!dkPortOk(v.port)) e.port = PORT_MSG;
    if (!DK_CMD_RE.test(v.buildCmd.trim())) e.buildCmd = 'Use letters, digits, spaces and . _ / : = @ % + , ~ - only. For example npm run build.';
    if (!(dkPathOk(v.outDir.trim()) && v.outDir.trim() !== '.')) e.outDir = 'Write a folder such as dist or build. No .. and no leading slash.';
    if (v.apiProxy && !DK_URL_RE.test(v.apiUrl.trim())) e.apiUrl = 'Write it like http://backend:3000: http or https, a host name, and an optional port. No path.';
    return e;
  },

  build(v) {
    const port = v.port.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    add('# ---- Stage 1: build the site with Node. ----');
    add(`FROM ${DK_IMG.node(v.nodeV)} AS build`, 'Node is needed only to build. This whole stage is thrown away afterwards.');
    add('WORKDIR /app', 'The folder where the next commands run.');
    add('COPY package.json package-lock.json ./', 'Copy only the package lists first, so the next step is cached until they change.');
    add('RUN npm ci', 'Install exactly what package-lock.json says.');
    add('COPY . .', 'Now your code.');
    add(`RUN ${v.buildCmd.trim()}`, 'Compile and bundle the site into plain files.');
    add('');
    add('# ---- Stage 2: serve the finished files with nginx. ----');
    add(`FROM ${DK_IMG.nginx}`, 'A small web server that runs as a normal user. No Node, no source code, no dev packages: the image is tiny and has little to attack.');
    add('COPY nginx.conf /etc/nginx/conf.d/default.conf', 'The nginx settings that come with this Dockerfile.');
    add(`COPY --from=build /app/${v.outDir.trim()} /usr/share/nginx/html`, 'Take ONLY the finished files from stage 1 and put them where nginx serves from.');
    add('USER nginx', 'Already the default. Written out to show the container is not root.');
    add(`EXPOSE ${port}`, 'Documentation only: the port nginx uses.');
    const hc = nginxHealth(port);
    add(hc[0], dkHealthNote);
    add(hc[1], 'wget --spider asks nginx for the home page without saving it.');
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      nginxConf(v, v.spa, true),
      dkIgnore([['node_modules', 'Packages are installed fresh inside the build stage.'], ['dist', 'Rebuilt inside the image.'], ['build'], ['.angular'], ['coverage']]),
    ];
  },

  zipName: () => 'docker-frontend.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' Your project must contain package-lock.json, because the Dockerfile uses npm ci. Open http://localhost:' + v.port.trim() + ' in a browser on the same machine.';
    return r;
  },
};

/* =====================================================================
   6. Go
   ===================================================================== */

const dkGo = {
  id: 'go',
  label: 'Go',
  ready: true,
  title: 'Go app',
  intro: 'Compile your Go program in one stage, then ship just the single binary in a tiny final image. The result is often under 20 MB.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        dkNameField('mygoapp'),
        dkVer('goV', 'Go version', [['1.26', '1.26'], ['1.27', '1.27']], '1.27'),
        { id: 'pkg', type: 'text', label: 'Package to build', hint: 'A single dot (.) if main.go is in the top folder, or a path such as ./cmd/server.', default: '.' },
        dkPortField('8080'),
      ],
    },
    {
      legend: 'Final image',
      fields: [
        { id: 'final', type: 'select', label: 'What does the final image start from?', options: [['distroless', 'Distroless (no shell, smallest attack surface)'], ['alpine', 'Alpine (has a shell and tools, for debugging)']], default: 'distroless', hint: 'Distroless is safest. Pick Alpine if you want to open a shell inside the container, or need a health check.' },
      ],
    },
    {
      legend: 'Health',
      optional: true,
      fields: [
        { id: 'health', type: 'check', label: 'Add a health check (Alpine only)', default: false, hint: 'Distroless has no shell or wget, so it cannot run one. Use Compose or Kubernetes probes instead.' },
        { id: 'healthPath', type: 'text', label: 'Health check address', hint: 'A path your app answers, such as /health.', default: '/health', showIf: { field: 'health', in: [true] } },
      ],
    },
  ],

  validate(v) {
    const e = {};
    dkCommon(v, e);
    if (!DK_GOPKG_RE.test(v.pkg.trim()) || !dkNoDots(v.pkg.trim())) e.pkg = 'Write a single dot, or a path starting with ./ such as ./cmd/server. No ..';
    if (v.health && v.final === 'distroless') e.health = 'Distroless has no shell or wget, so a health check cannot run. Choose Alpine, or turn the health check off.';
    return e;
  },

  build(v) {
    const port = v.port.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    add('# ---- Stage 1: compile. ----');
    add(`FROM ${DK_IMG.go(v.goV)} AS build`, 'The official Go image has the compiler. This stage is thrown away afterwards.');
    add('WORKDIR /src', 'The folder where the next commands run.');
    add('COPY go.mod go.sum ./', 'Copy only the dependency lists first, so the next step is cached until they change.');
    add('RUN go mod download', 'Download the libraries. Cached until go.mod or go.sum changes.');
    add('COPY . .', 'Now your code.');
    add(`RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/app ${v.pkg.trim()}`, 'CGO_ENABLED=0 makes a fully self-contained binary with no C libraries. -trimpath removes your folder names from it. -s -w strip debug information, so it is smaller. -o names the output file.');
    add('');
    add('# ---- Stage 2: the image that runs. ----');
    if (v.final === 'distroless') {
      add(`FROM ${DK_IMG.distroless}`, 'Almost empty: no shell, no package manager, only what a static program needs. "nonroot" means it runs as a normal user.');
      add('COPY --from=build /out/app /app', 'Take only the compiled binary from stage 1.');
      add('USER nonroot:nonroot', 'Already the default for this tag. Written out to make it clear.');
    } else {
      add(`FROM ${DK_IMG.alpine}`, 'A tiny Linux with a shell and basic tools. Useful when you want to look inside the container.');
      add('RUN adduser -D -u 10001 appuser', 'Make a normal user. -D means no password.');
      add('COPY --from=build /out/app /app', 'Take only the compiled binary from stage 1.');
      add('USER appuser', 'Run as the normal user.');
    }
    add(`EXPOSE ${port}`, 'Documentation only: the port the app uses.');
    if (v.health && v.final === 'alpine') {
      add(`${HC_OPTS} \\`, dkHealthNote);
      add(`  CMD ["wget", "--spider", "-q", "http://127.0.0.1:${port}${v.healthPath.trim()}"]`, 'wget is part of Alpine. --spider asks without saving the page, and a failure makes it exit with an error.');
    }
    add('ENTRYPOINT ["/app"]', 'The program the container runs. The square-bracket form starts it directly, so it receives stop signals.');
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      dkIgnore([['bin', 'Your local build output.'], ['vendor', 'Only if you do not use a vendor folder. Remove this line if you do.'], ['*.test'], ['*.out']]),
    ];
  },

  zipName: () => 'docker-go.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' Your project must contain go.mod and go.sum. Your app must listen on 0.0.0.0 (or just :' + v.port.trim() + '), not only localhost.';
    return r;
  },
};

/* =====================================================================
   7. Java
   ===================================================================== */

const dkJava = {
  id: 'java',
  label: 'Java',
  ready: true,
  title: 'Java app (Spring Boot, Maven)',
  intro: 'Build the jar with Maven in one stage, then run it with a slim Java runtime in the next. The compiler and Maven never reach the final image.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        dkNameField('myjavaapp'),
        dkVer('javaV', 'Java version', [['17', '17 (LTS, extended support only)'], ['21', '21 (LTS)'], ['25', '25 (LTS)']], '21'),
        dkPortField('8080', 'Spring Boot uses 8080 by default.'),
        { id: 'mem', type: 'select', label: 'How much of the container’s memory may Java use?', options: [['50', '50%'], ['75', '75% (recommended)'], ['85', '85%']], default: '75', hint: 'Java reads the container’s memory limit and keeps this share for its heap. The rest is left for everything else.' },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!DK_NAME_RE.test(v.image.trim())) e.image = 'Use lowercase letters, digits and . _ - only, starting with a letter or digit.';
    if (!dkPortOk(v.port)) e.port = PORT_MSG;
    return e;
  },

  build(v) {
    const port = v.port.trim();
    const { lines, add } = dkFile();
    add('# syntax=docker/dockerfile:1', 'Tells Docker which Dockerfile language version to use. It must be the first line.');
    add('');
    add('# ---- Stage 1: build the jar. ----');
    add(`FROM ${DK_IMG.mvn(v.javaV)} AS build`, 'An image with Maven and the Java compiler. Large, but only used here.');
    add('WORKDIR /build', 'The folder where the next commands run.');
    add('COPY pom.xml .', 'Copy only the build recipe first, so the next step is cached until it changes.');
    add('RUN mvn -B dependency:go-offline', 'Download every library now. -B is "batch mode": plain output with no progress bars. Cached until pom.xml changes.');
    add('COPY src ./src', 'Now your code.');
    add('RUN mvn -B package -DskipTests', 'Compile and pack the jar. Tests are skipped here: run them in your CI pipeline, before the image is built.');
    add('');
    add('# ---- Stage 2: run it. ----');
    add(`FROM ${DK_IMG.jre(v.javaV)}`, 'A runtime-only Java (JRE): it can run programs but not compile them. Smaller and safer than a full JDK.');
    add('RUN useradd --create-home --uid 10001 appuser', 'A normal user. Java should not run as root.');
    add('WORKDIR /app');
    add('COPY --from=build --chown=appuser:appuser /build/target/*.jar app.jar', 'Take only the finished jar. The * means "whatever version number it has".');
    add('USER appuser', 'Run as the normal user.');
    add(`EXPOSE ${port}`, 'Documentation only: the port the app uses.');
    add(`ENTRYPOINT ["java", "-XX:MaxRAMPercentage=${v.mem}", "-jar", "app.jar"]`, `Starts the app. MaxRAMPercentage=${v.mem} lets Java use that share of the container’s memory limit. Without it, older setups could read the whole machine’s memory and be killed.`);
    return [
      { path: 'Dockerfile', label: 'Dockerfile', lines },
      dkIgnore([['target', 'Your local build output. The image builds its own.'], ['*.iml'], ['.mvn/wrapper/maven-wrapper.jar']]),
    ];
  },

  zipName: () => 'docker-java.zip',

  run(v) {
    const r = dkRun(v.image.trim(), v.port.trim());
    r.where += ' Your project needs pom.xml and a src folder, and the build must produce exactly one jar in target/. For a health check, add Spring Boot Actuator and use a Compose or Kubernetes probe on /actuator/health.';
    return r;
  },
};

/* =====================================================================
   8. Docker Compose
   ===================================================================== */

const DK_DBS = {
  postgres: { name: 'PostgreSQL', image: DK_IMG.postgres, port: 5432, vol: '/var/lib/postgresql/data', url: (u, p, d) => `postgresql://${u}:${p}@db:5432/${d}` },
  mysql: { name: 'MySQL', image: DK_IMG.mysql, port: 3306, vol: '/var/lib/mysql', url: (u, p, d) => `mysql://${u}:${p}@db:3306/${d}` },
  mongo: { name: 'MongoDB', image: DK_IMG.mongo, port: 27017, vol: '/data/db', url: (u, p, d) => `mongodb://${u}:${p}@db:27017/${d}?authSource=admin` },
};

const dkCompose = {
  id: 'compose',
  label: 'Compose',
  ready: true,
  title: 'Docker Compose',
  intro: 'Run your app together with a database and a cache using one command. Passwords live in a .env file that stays out of Git, never in the compose file.',

  groups: [
    {
      legend: 'Your app',
      fields: [
        { id: 'svc', type: 'text', label: 'Service name', hint: 'The app’s name inside Compose. Other containers reach it by this name.', default: 'web' },
        { id: 'port', type: 'text', label: 'Port the app listens on inside', hint: 'The same port as in your Dockerfile.', default: '8000' },
        { id: 'hostPort', type: 'text', label: 'Port to open on this machine', hint: 'You will visit http://localhost:THIS. It can match the one above.', default: '8000' },
      ],
    },
    {
      legend: 'Database',
      fields: [
        { id: 'db', type: 'select', label: 'Database', options: [['none', 'None'], ['postgres', 'PostgreSQL'], ['mysql', 'MySQL'], ['mongo', 'MongoDB']], default: 'postgres' },
        { id: 'dbName', type: 'text', label: 'Database name', hint: 'Lowercase letters, digits and _.', default: 'appdb', showIf: { field: 'db', in: ['postgres', 'mysql', 'mongo'] } },
        { id: 'dbUser', type: 'text', label: 'Database user', hint: 'Lowercase letters, digits and _. The password is set in .env.', default: 'appuser', showIf: { field: 'db', in: ['postgres', 'mysql', 'mongo'] } },
        { id: 'dbPublish', type: 'check', label: 'Let tools on this machine connect to the database', default: false, hint: 'Opens the database port on 127.0.0.1 only. Leave off unless you need a database tool.', showIf: { field: 'db', in: ['postgres', 'mysql', 'mongo'] } },
      ],
    },
    {
      legend: 'More',
      optional: true,
      fields: [
        { id: 'redis', type: 'check', label: 'Add Redis (cache or queue)', default: false },
        { id: 'restart', type: 'check', label: 'Restart containers after a crash or reboot', default: true },
      ],
    },
  ],

  validate(v) {
    const e = {};
    if (!DK_NAME_RE.test(v.svc.trim())) e.svc = 'Use lowercase letters, digits and . _ - only.';
    if (!/^\d{2,5}$/.test(v.port.trim()) || Number(v.port) > 65535 || Number(v.port) < 80) e.port = 'Use a port number, such as 8000.';
    if (!dkPortOk(v.hostPort)) e.hostPort = PORT_MSG;
    if (v.db !== 'none') {
      if (!DK_DB_RE.test(v.dbName.trim())) e.dbName = 'Use lowercase letters, digits and _, starting with a letter.';
      if (!DK_DB_RE.test(v.dbUser.trim())) e.dbUser = 'Use lowercase letters, digits and _, starting with a letter.';
    }
    return e;
  },

  build(v) {
    const svc = v.svc.trim();
    const db = v.db === 'none' ? null : DK_DBS[v.db];
    const dbName = v.dbName.trim();
    const dbUser = v.dbUser.trim();
    const { lines, add } = dkFile();
    add('# Runs your whole stack with:  docker compose up -d', 'Compose reads this file and starts every service in it, on a private network.');
    add('services:', 'A list of containers. Each name below is one service.');
    add(`  ${svc}:`, 'Your app. Other services reach it by this name.');
    add('    build: .', 'Build the image from the Dockerfile in this folder.');
    add(`    ports:`, 'Which ports to open on this machine.');
    add(`      - "${v.hostPort.trim()}:${v.port.trim()}"`, 'MACHINE:CONTAINER. Quoted, so YAML cannot misread it as a number in base 60.');
    add('    environment:', 'Settings passed to the app. Values come from the .env file.');
    if (db) add(`      DATABASE_URL: ${db.url('${DB_USER}', '${DB_PASSWORD}', '${DB_NAME}')}`, 'How the app finds the database. "db" is the service name below: Compose makes it a host name. The ${...} parts are filled from .env.');
    if (v.redis) add('      REDIS_URL: redis://cache:6379/0', 'How the app finds Redis. "cache" is the service name below.');
    if (!db && !v.redis) add('      APP_ENV: production', 'An example setting. Replace it with your own.');
    if (db || v.redis) {
      add('    depends_on:', 'Start these first.');
      if (db) { add('      db:'); add('        condition: service_healthy', 'Wait until the database says it is ready, not just started. Otherwise the app often crashes at start-up.'); }
      if (v.redis) { add('      cache:'); add('        condition: service_healthy', 'Wait until Redis answers.'); }
    }
    if (v.restart) add('    restart: unless-stopped', 'Start again after a crash or a reboot, unless you stopped it yourself.');
    if (db) {
      add('');
      add('  db:', `The ${db.name} database. The name "db" is its host name for the other containers.`);
      add(`    image: ${db.image}`, 'An official image with a fixed version, so an update never surprises you.');
      if (v.db === 'postgres') {
        add('    environment:', 'First-start settings. They only take effect when the data folder is empty.');
        add('      POSTGRES_DB: ${DB_NAME}', 'Database created at first start.');
        add('      POSTGRES_USER: ${DB_USER}', 'The user created at first start.');
        add('      POSTGRES_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD in .env}', 'Read from .env. The :? part stops Compose with a clear message if you forgot to set it.');
      } else if (v.db === 'mysql') {
        add('    environment:', 'First-start settings. They only take effect when the data folder is empty.');
        add('      MYSQL_DATABASE: ${DB_NAME}', 'Database created at first start.');
        add('      MYSQL_USER: ${DB_USER}', 'A normal user for the app (not root).');
        add('      MYSQL_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD in .env}', 'That user’s password, read from .env.');
        add('      MYSQL_ROOT_PASSWORD: ${DB_ROOT_PASSWORD:?set DB_ROOT_PASSWORD in .env}', 'The administrator password. Use a different one from the user’s.');
      } else {
        add('    environment:', 'First-start settings. They only take effect when the data folder is empty.');
        add('      MONGO_INITDB_ROOT_USERNAME: ${DB_USER}', 'The administrator created at first start.');
        add('      MONGO_INITDB_ROOT_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD in .env}', 'Read from .env.');
        add('      MONGO_INITDB_DATABASE: ${DB_NAME}', 'Database created at first start.');
      }
      add('    volumes:', 'Where data is kept.');
      add(`      - dbdata:${db.vol}`, 'A named volume. Without it, all your data is lost when the container is removed. "dbdata" is declared at the bottom.');
      if (v.dbPublish) {
        add('    ports:');
        add(`      - "127.0.0.1:${db.port}:${db.port}"`, '127.0.0.1 means only this machine can connect. Never publish a database port to the whole network.');
      }
      add('    healthcheck:', 'How Compose knows the database is ready.');
      if (v.db === 'postgres') add('      test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]', 'pg_isready asks Postgres if it accepts connections. $$ (two dollar signs) stops Compose from filling the value itself: the shell inside the container does it.');
      else if (v.db === 'mysql') add('      test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1"]', 'mysqladmin ping succeeds when the server is up.');
      else add('      test: ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand(\'ping\')"]', 'Asks MongoDB to answer a ping.');
      add('      interval: 10s', 'Check every 10 seconds.');
      add('      timeout: 5s', 'Give each check 5 seconds.');
      add('      retries: 5', 'After 5 failures in a row it is marked unhealthy.');
      if (v.restart) add('    restart: unless-stopped');
    }
    if (v.redis) {
      add('');
      add('  cache:', 'Redis, an in-memory store used for caches, sessions and queues. Reached by the host name "cache".');
      add(`    image: ${DK_IMG.redis}`, 'Fixed version, small Alpine build.');
      add('    healthcheck:');
      add('      test: ["CMD", "redis-cli", "ping"]', 'redis-cli ping answers PONG when Redis is ready.');
      add('      interval: 10s');
      add('      timeout: 3s');
      add('      retries: 5');
      if (v.restart) add('    restart: unless-stopped');
    }
    if (db) {
      add('');
      add('volumes:', 'Storage that outlives containers.');
      add('  dbdata:', 'The database files. Delete them on purpose with: docker compose down -v');
    }
    const env = dkFile();
    env.add('# Copy this file to .env and set real values.  cp .env.example .env', 'Docker Compose reads .env by itself, from the folder it is run in.');
    env.add('# .env must never be committed to Git. It is already in .dockerignore and should be in .gitignore.');
    if (db) {
      env.add(`DB_NAME=${dbName}`, 'The database name.');
      env.add(`DB_USER=${dbUser}`, 'The database user.');
      env.add('DB_PASSWORD=change-me-to-a-long-random-password', 'Replace it. Use letters and digits only, because it is placed inside a web address. Make one with: openssl rand -hex 24');
      if (v.db === 'mysql') env.add('DB_ROOT_PASSWORD=change-me-to-another-long-password', 'A different password for the administrator.');
    } else {
      env.add('APP_ENV=production', 'An example setting.');
    }
    return [
      { path: 'compose.yaml', label: 'compose.yaml', lines },
      { path: '.env.example', label: '.env.example', lines: env.lines },
    ];
  },

  zipName: () => 'docker-compose.zip',

  run(v) {
    const hp = v.hostPort.trim();
    const hasDb = v.db !== 'none';
    return {
      where: DK_WHERE + ' Put compose.yaml and .env.example next to your Dockerfile.',
      commands: [
        ...(hasDb ? [
          { cmd: 'cp .env.example .env', what: 'Make your own settings file from the example.' },
          { cmd: 'nano .env', what: 'Open it, and replace each change-me value with a long random one. (Or edit it in Notepad on your PC and copy it with SCP.)' },
        ] : []),
        { cmd: 'docker compose up -d --build', what: 'Builds your app image, then starts every service in the background.' },
        { cmd: 'docker compose ps', what: 'Lists the services and their state. Look for "running" and "healthy".' },
        { cmd: `curl http://localhost:${hp}`, what: 'Check that your app answers.' },
        { cmd: `docker compose logs -f ${v.svc.trim()}`, what: 'Follow your app’s log. Press Ctrl+C to stop watching (the app keeps running).' },
        { cmd: 'docker compose down', what: 'Stop and remove the containers. Your database data stays in its volume.' },
      ],
      flags: [
        { flag: 'docker compose', meaning: 'Manage a group of containers described in compose.yaml. (It is two words: the old docker-compose command is retired.)' },
        { flag: 'up', meaning: 'Create and start everything.' },
        { flag: '-d', meaning: 'Detached: run in the background.' },
        { flag: '--build', meaning: 'Rebuild your image before starting, so your latest code is used.' },
        { flag: 'ps', meaning: 'Show the state of each service.' },
        { flag: 'logs -f', meaning: 'Show logs. -f follows new lines as they appear.' },
        { flag: 'down', meaning: 'Stop and remove containers and the network. Add -v to delete the volumes (your data) too.' },
        { flag: 'cp / nano', meaning: 'Copy a file; open a text editor in the terminal.' },
      ],
    };
  },
};

const DOCKER_TOOLS = [dkPython, dkDjango, dkNode, dkStatic, dkFrontend, dkGo, dkJava, dkCompose];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = { DOCKER_TOOLS, DK_IMG };
