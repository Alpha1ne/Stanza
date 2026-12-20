'use strict';

/*
  docker-ref.js — five Docker reference pages: concepts, Dockerfile
  instructions, commands, Compose and errors.

  Same shape as argocd-ref.js. A group with a `kind` shows its examples as a
  code block. A group without one shows single-line commands.
*/

/* ===================================================================== *
 *  Concepts
 * ===================================================================== */

const DK_CONCEPT_WORDS = [
  ['Image', 'A read-only package: your app plus everything it needs to run. Like a recipe that never changes.'],
  ['Container', 'A running copy of an image. Like a meal cooked from the recipe. You can start many from one image.'],
  ['Dockerfile', 'A text file of steps that builds an image.'],
  ['Layer', 'One step of a build, saved. Docker reuses unchanged layers, which makes rebuilds fast.'],
  ['Registry', 'A place images are stored and downloaded from, such as Docker Hub.'],
  ['Volume', 'Storage that outlives a container, for data you want to keep.'],
  ['Build context', 'The folder Docker uploads before a build. The dot in docker build . is this folder.'],
  ['Tag', 'A label on an image, usually a version such as 1.4 or 3.13-slim.'],
];

const DK_CONCEPT_GROUPS = [
  {
    id: 'idea',
    tool: 'The idea',
    kind: 'text',
    title: 'The idea: ship the app with its world',
    blurb: 'Docker packs an app and everything it needs into one unit that runs the same on your laptop, a test server and production.',
    commands: [
      {
        id: 'works',
        cmd: `Dockerfile  ──docker build──▶  image  ──docker run──▶  container
(the recipe)                   (the package)               (the running app)`,
        title: 'Dockerfile, image, container',
        what: 'Three things, in order. You write a Dockerfile. Docker builds it into an image. You run the image, and each run is a container.',
        use: 'Almost every Docker sentence is about one of these three.',
        parts: [['Dockerfile', 'Text. You write and edit it.'], ['image', 'The built result. It does not change.'], ['container', 'A live, running copy. It can be stopped, deleted and started again from the image.']],
        tips: ['Deleting a container does not delete the image.', 'Anything a container writes to its own disk disappears when it is removed. Use a volume for data you keep.'],
      },
      {
        id: 'vm',
        cmd: `Virtual machine:  app + libraries + a whole operating system, on a hypervisor
Container:        app + libraries, sharing the host's kernel`,
        title: 'A container is not a virtual machine',
        what: 'A VM carries its own operating system. A container shares the host’s kernel and carries only the app and its libraries.',
        use: 'This is why containers start in a second and weigh megabytes, not gigabytes.',
        parts: [['kernel', 'The core of the operating system. Containers share it, so a Linux container needs a Linux kernel (Docker Desktop on Windows and Mac runs a small Linux VM for this).']],
        tips: ['Sharing a kernel is also why containers are less isolated than VMs. Run as a normal user and keep images small.'],
      },
      {
        id: 'ports',
        cmd: 'docker run -p 8080:3000 myapp',
        title: 'Why you need -p',
        what: 'A container has its own private network. The app inside listens on a port that nothing outside can reach until you publish it.',
        use: 'The usual reason "it runs but I cannot open it".',
        parts: [['-p', 'Publish a port.'], ['8080', 'The port on YOUR machine. You visit http://localhost:8080.'], ['3000', 'The port INSIDE the container, where the app listens.']],
        tips: ['The app must listen on 0.0.0.0 inside the container. If it listens only on 127.0.0.1 or localhost, -p cannot reach it.'],
      },
    ],
  },
  {
    id: 'build',
    tool: 'Building',
    kind: 'yaml',
    title: 'How building works',
    blurb: 'The ideas that make a Dockerfile fast, small and safe.',
    commands: [
      {
        id: 'layers',
        cmd: `COPY requirements.txt .      # layer 1
RUN pip install -r requirements.txt   # layer 2
COPY . .                     # layer 3`,
        title: 'Layers and the cache',
        what: 'Every instruction makes a layer. Docker keeps each one. On the next build it reuses a layer if that step and everything before it are unchanged.',
        use: 'Order the steps from "changes rarely" to "changes often". Then a code edit only redoes the last layer.',
        parts: [['layer 1 and 2', 'Change only when your requirements change. Cached on most builds.'], ['layer 3', 'Your code. It changes all the time, so it goes last.']],
        tips: ['The most common slow build: COPY . . before pip install or npm install. Every code edit then reinstalls every package.'],
      },
      {
        id: 'multistage',
        cmd: `FROM golang:1.27-alpine AS build
RUN go build -o /out/app .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/app /app`,
        title: 'Multi-stage builds',
        what: 'Use several FROM lines. Build in a big image full of tools, then copy only the result into a small clean one.',
        use: 'The final image has no compiler, no source and no dev packages: smaller and safer.',
        parts: [['AS build', 'Names the first stage.'], ['FROM ... (second)', 'Starts a new stage from scratch. Only the last stage becomes the image.'], ['COPY --from=build', 'Copy files out of the earlier stage.']],
        tips: ['Most Stanza generators use this.'],
      },
      {
        id: 'ignore',
        cmd: `.git
.env
node_modules`,
        title: '.dockerignore',
        what: 'A list of files Docker must not send to the build. It works like .gitignore.',
        use: 'Keeps secrets out of the image, and makes the build start faster.',
        parts: [['.git', 'Your history. Large, and not needed in the image.'], ['.env', 'Real passwords. Never copy these into an image.'], ['node_modules', 'Packages built for your machine, not the image’s.']],
        careful: 'Anything copied into an image can be read by anyone who gets the image, even if a later step deletes it. Never COPY secrets.',
      },
      {
        id: 'nonroot',
        cmd: `RUN useradd --create-home --uid 10001 appuser
USER appuser`,
        title: 'Do not run as root',
        what: 'By default a container’s program runs as root. A bug in the app would then hand an attacker root inside the container.',
        use: 'Add a normal user and switch to it with USER. Do it in every image.',
        parts: [['useradd', 'Make a user.'], ['--uid 10001', 'A fixed number, so file ownership is predictable.'], ['USER', 'Everything after this line, and the container itself, runs as that user.']],
        tips: ['A normal user cannot open ports below 1024. Use 8080, 3000, 8000 and so on.'],
      },
      {
        id: 'pin',
        cmd: 'FROM python:3.13-slim',
        title: 'Pin your versions',
        what: 'Always give the image a version tag. Without one, or with :latest, a rebuild next month may pull a different version and break.',
        use: 'Repeatable builds. A tag such as 3.13-slim gets small fixes but not a new major version.',
        parts: [['python', 'The image name.'], ['3.13', 'The Python version.'], ['slim', 'The small Debian-based variant. alpine is smaller still, but uses a different C library that some packages dislike.']],
      },
    ],
  },
  {
    id: 'run',
    tool: 'Running',
    kind: 'yaml',
    title: 'Running and keeping things',
    blurb: 'What happens after the build.',
    commands: [
      {
        id: 'volumes',
        cmd: `docker run -d -v dbdata:/var/lib/postgresql/data postgres:17-alpine`,
        title: 'Volumes keep your data',
        what: 'A volume is storage managed by Docker that lives outside any one container.',
        use: 'Databases, uploads, anything that must survive deleting or replacing the container.',
        parts: [['-v', 'Attach a volume.'], ['dbdata', 'The volume’s name. Docker makes it if it does not exist.'], ['/var/lib/postgresql/data', 'Where it appears inside the container.']],
        tips: ['docker compose down keeps volumes. docker compose down -v deletes them, and your data with them.'],
      },
      {
        id: 'env',
        cmd: 'docker run --env-file .env myapp',
        title: 'Settings and secrets: environment variables',
        what: 'The usual way to give a container its settings, such as a database address or a password.',
        use: 'The same image runs in dev and production with different settings.',
        parts: [['--env-file .env', 'Read NAME=value lines from a file. Nothing secret appears in the command or in your shell history.']],
        careful: 'Do not write passwords in the Dockerfile (ENV or ARG). They stay in the image history for anyone to read.',
      },
      {
        id: 'health',
        cmd: 'HEALTHCHECK --interval=30s CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1',
        title: 'Health checks',
        what: 'A command Docker runs inside the container on a timer. Exit code 0 means healthy.',
        use: 'docker ps shows healthy or unhealthy. Compose can wait for "healthy" before starting something that depends on it.',
        parts: [['--interval=30s', 'Run it every 30 seconds.'], ['|| exit 1', 'If the command fails, exit with 1 (unhealthy).']],
        tips: ['A running container is not necessarily working. A health check tells them apart.'],
      },
    ],
  },
];

/* ===================================================================== *
 *  Dockerfile instructions
 * ===================================================================== */

const DK_INSTR_WORDS = [
  ['Instruction', 'One line of a Dockerfile that starts with a keyword, such as FROM or RUN.'],
  ['Build time', 'While docker build runs. FROM, COPY and RUN happen now.'],
  ['Run time', 'When the container starts. CMD and ENTRYPOINT happen now.'],
  ['Shell form', 'CMD npm start: runs through /bin/sh -c.'],
  ['Exec form', 'CMD ["npm", "start"]: runs the program directly. Preferred.'],
];

const DK_INSTR_GROUPS = [
  {
    id: 'base',
    tool: 'Start and copy',
    kind: 'yaml',
    title: 'Starting an image and putting files in',
    blurb: 'The instructions that choose a base and bring your files in.',
    commands: [
      {
        id: 'from',
        cmd: 'FROM node:22-alpine AS build',
        title: 'FROM',
        what: 'Chooses the image to start from. Every Dockerfile begins with it.',
        use: 'Pick an official image for your language, with a version tag.',
        parts: [['FROM', 'Start here.'], ['node:22-alpine', 'Image name, then a colon, then the tag.'], ['AS build', 'Optional: names this stage, so a later stage can copy from it.']],
        tips: ['A second FROM begins a new stage.'],
      },
      {
        id: 'workdir',
        cmd: 'WORKDIR /app',
        title: 'WORKDIR',
        what: 'Sets the folder that later instructions run in. Docker makes it if it is missing.',
        use: 'Use it instead of RUN cd /app.',
        parts: [['/app', 'The folder.']],
        tips: ['After WORKDIR /app, COPY . . means "copy into /app".'],
      },
      {
        id: 'copy',
        cmd: 'COPY --chown=appuser:appuser . .',
        title: 'COPY',
        what: 'Copies files from your project into the image.',
        use: 'To bring your code, config files and the output of earlier stages.',
        parts: [['COPY', 'Copy.'], ['--chown=appuser:appuser', 'Make this user the owner of the copied files.'], ['. (first)', 'The source: your build context (the folder you build in).'], ['. (second)', 'The destination: the current WORKDIR in the image.']],
        tips: ['COPY --from=build /out/app /app copies from an earlier stage instead of your folder.', 'Prefer COPY over ADD. ADD also unpacks archives and downloads URLs, which surprises people.'],
      },
      {
        id: 'add',
        cmd: 'ADD site.tar.gz /srv/',
        title: 'ADD',
        what: 'Like COPY, but it also unpacks local .tar files and can download from a URL.',
        use: 'Rarely. Use it only when you want the unpacking.',
        parts: [['site.tar.gz', 'A local archive. ADD unpacks it.']],
        careful: 'Downloading with ADD gives you no checksum check and no cache control. Use RUN curl with a checksum, or COPY.',
      },
    ],
  },
  {
    id: 'doing',
    tool: 'Running steps',
    kind: 'yaml',
    title: 'Doing things while building',
    blurb: 'Instructions that change the image as it is built.',
    commands: [
      {
        id: 'run',
        cmd: 'RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*',
        title: 'RUN',
        what: 'Runs a command while building, and saves the result as a layer.',
        use: 'Install packages, compile, create folders.',
        parts: [['apt-get update', 'Refresh the package list.'], ['&&', 'Only continue if the last command worked.'], ['install -y', '-y answers yes, since nothing can type during a build.'], ['--no-install-recommends', 'Skip optional extras.'], ['rm -rf /var/lib/apt/lists/*', 'Delete the lists in the same layer, so they do not make the image bigger.']],
        tips: ['Join update and install in ONE RUN. Separate lines can use an old cached update and fail to find packages.', 'Every RUN is a layer. Chain related commands with &&.'],
      },
      {
        id: 'env',
        cmd: 'ENV NODE_ENV=production',
        title: 'ENV',
        what: 'Sets an environment variable, for the build and for the running container.',
        use: 'Settings that are the same everywhere, such as NODE_ENV or PYTHONUNBUFFERED.',
        parts: [['NODE_ENV', 'The variable.'], ['production', 'Its value.']],
        careful: 'Never put a password in ENV. It is stored in the image and shown by docker history.',
      },
      {
        id: 'arg',
        cmd: 'ARG APP_VERSION=1.0',
        title: 'ARG',
        what: 'A value you can change at build time with --build-arg. It is not there when the container runs.',
        use: 'A version number or a build option.',
        parts: [['ARG', 'Declare a build-time variable.'], ['=1.0', 'A default, used if --build-arg is not given.']],
        careful: 'Build arguments are visible in the image history. Do not pass secrets with them.',
      },
      {
        id: 'user',
        cmd: 'USER appuser',
        title: 'USER',
        what: 'Chooses who later instructions, and the running container, run as.',
        use: 'Always switch to a normal user before CMD.',
        parts: [['appuser', 'A user created earlier with useradd or adduser.']],
        tips: ['USER root near the end of a Dockerfile is a red flag. Stanza’s checker warns about it.'],
      },
    ],
  },
  {
    id: 'start',
    tool: 'Starting',
    kind: 'yaml',
    title: 'What happens when the container starts',
    blurb: 'These do not run while building. They describe how to run the image.',
    commands: [
      {
        id: 'cmd',
        cmd: 'CMD ["gunicorn", "--bind", "0.0.0.0:8000", "app:app"]',
        title: 'CMD',
        what: 'The default command the container runs. It can be replaced on the command line.',
        use: 'Start your app.',
        parts: [['CMD', 'The default command.'], ['["gunicorn", ...]', 'Exec form: a list of words, each in quotes. Docker runs the program directly.']],
        tips: ['Use exec form. Shell form (CMD gunicorn ...) puts a shell in front, and then stop signals may never reach your app, so it takes 10 seconds to stop.', 'If CMD ends, the container stops.'],
      },
      {
        id: 'entrypoint',
        cmd: 'ENTRYPOINT ["/app"]',
        title: 'ENTRYPOINT',
        what: 'The program that always runs. Anything after the image name in docker run is handed to it as arguments.',
        use: 'Images that behave like one command, such as a compiled Go binary.',
        parts: [['ENTRYPOINT', 'The fixed program.']],
        tips: ['With both: ENTRYPOINT is the program, CMD is its default arguments.'],
      },
      {
        id: 'expose',
        cmd: 'EXPOSE 8080',
        title: 'EXPOSE',
        what: 'Documents which port the app uses.',
        use: 'For people, and for tools. It does NOT open the port.',
        parts: [['8080', 'The port inside the container.']],
        careful: 'Only -p at run time (or ports: in Compose) makes a port reachable.',
      },
      {
        id: 'healthcheck',
        cmd: 'HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1',
        title: 'HEALTHCHECK',
        what: 'A command Docker runs inside the container to see whether the app is working.',
        use: 'So docker ps and Compose can tell "running" from "working".',
        parts: [['--interval', 'How often to check. Default 30s.'], ['--timeout', 'How long one check may take. Default 30s.'], ['--start-period', 'Grace time while the app starts up. Failures in this time do not count. Default 0s.'], ['--retries', 'How many failures in a row mean unhealthy. Default 3.'], ['CMD ...', 'The check. Exit code 0 is healthy, 1 is unhealthy.']],
        tips: ['Only the last HEALTHCHECK in a Dockerfile counts.'],
      },
      {
        id: 'volume',
        cmd: 'VOLUME /data',
        title: 'VOLUME',
        what: 'Marks a folder as a place for data that should live outside the container.',
        use: 'Rarely needed. Prefer naming volumes with -v or in Compose.',
        parts: [['/data', 'The folder.']],
      },
    ],
  },
];

/* ===================================================================== *
 *  Commands
 * ===================================================================== */

const DK_COMMAND_WORDS = [
  ['docker', 'The Docker command-line tool. It talks to the Docker engine running on your machine.'],
  ['Engine', 'The background program that builds images and runs containers.'],
  ['sudo', 'Run as the administrator. On a Linux VM you may need it, unless your user is in the docker group.'],
];

const DK_COMMAND_GROUPS = [
  {
    id: 'images',
    tool: 'Images',
    title: 'Build and manage images',
    blurb: 'Commands that make, list and remove images.',
    commands: [
      { id: 'build', cmd: 'docker build -t myapp:1.0 .', title: 'Build an image', what: 'Reads the Dockerfile in this folder and builds an image from it.', use: 'After you change the Dockerfile or your code.', parts: [['docker build', 'Build an image.'], ['-t myapp:1.0', 'Name it myapp, with the tag 1.0.'], ['.', 'The build context: this folder.']], tips: ['-f OTHERFILE uses a Dockerfile with a different name.', '--no-cache ignores the layer cache and rebuilds everything.'] },
      { id: 'images', cmd: 'docker images', title: 'List images', what: 'Shows the images stored on this machine, with their size.', use: 'To check a build worked, or to see what is using disk.', parts: [['docker images', 'List the images.']] },
      { id: 'pull', cmd: 'docker pull nginx:1.30-alpine', title: 'Download an image', what: 'Downloads an image from a registry (Docker Hub by default).', use: 'To fetch it before you need it. docker run does it for you if the image is missing.', parts: [['docker pull', 'Download.'], ['nginx:1.28-alpine', 'Name and tag.']] },
      { id: 'tag', cmd: 'docker tag myapp:1.0 myuser/myapp:1.0', title: 'Give an image another name', what: 'Adds a second name to an image. The image is not copied.', use: 'Before pushing to a registry: the name must start with your registry account.', parts: [['myapp:1.0', 'The existing name.'], ['myuser/myapp:1.0', 'The new name.']] },
      { id: 'push', cmd: 'docker push myuser/myapp:1.0', title: 'Upload an image', what: 'Sends the image to a registry so other machines can pull it.', use: 'To share an image or deploy it somewhere else.', parts: [['docker push', 'Upload.']], tips: ['You must be logged in first: docker login. It asks for the password with a hidden prompt.'], careful: 'Never use docker login -p. The password would show in your shell history.' },
      { id: 'history', cmd: 'docker history myapp:1.0', title: 'See an image’s layers', what: 'Lists every layer with the instruction that made it and its size.', use: 'To find out why an image is big.', parts: [['docker history', 'Show the layers.']] },
      { id: 'rmi', cmd: 'docker rmi myapp:1.0', title: 'Remove an image', what: 'Deletes an image from this machine.', use: 'To free disk space.', parts: [['docker rmi', 'Remove an image.']], tips: ['It fails if a container still uses the image. Remove the container first.'] },
    ],
  },
  {
    id: 'containers',
    tool: 'Containers',
    title: 'Run and look after containers',
    blurb: 'The commands you use every day.',
    commands: [
      { id: 'run', cmd: 'docker run -d --name web -p 8080:8080 myapp:1.0', title: 'Start a container', what: 'Creates a container from an image and starts it.', use: 'To run your app.', parts: [['docker run', 'Create and start.'], ['-d', 'Detached: in the background.'], ['--name web', 'A name you choose.'], ['-p 8080:8080', 'Publish port: machine:container.'], ['myapp:1.0', 'The image.']], tips: ['--rm removes the container when it stops. Good for one-off commands.', '--env-file .env loads settings from a file.', '-e NAME=value sets one variable (not for secrets).'] },
      { id: 'ps', cmd: 'docker ps -a', title: 'List containers', what: 'Shows running containers. With -a, the stopped ones too.', use: 'To see what is running, and whether it is healthy.', parts: [['docker ps', 'List running containers.'], ['-a', 'All: include stopped ones.']] },
      { id: 'logs', cmd: 'docker logs -f --tail 100 web', title: 'Read the logs', what: 'Prints what the app wrote to its output.', use: 'The first thing to do when a container misbehaves.', parts: [['docker logs', 'Show output.'], ['-f', 'Follow: keep printing new lines. Ctrl+C stops watching.'], ['--tail 100', 'Only the last 100 lines.'], ['web', 'The container’s name.']] },
      { id: 'exec', cmd: 'docker exec -it web sh', title: 'Open a shell inside', what: 'Runs a command inside a running container. Here it opens a shell.', use: 'To look around: files, environment, network.', parts: [['docker exec', 'Run in a running container.'], ['-i', 'Keep input open.'], ['-t', 'Give it a terminal.'], ['sh', 'The command. Use bash if the image has it.']], tips: ['Distroless images have no shell. Use an Alpine or Debian variant to debug.'] },
      { id: 'stop', cmd: 'docker stop web', title: 'Stop a container', what: 'Asks the app to shut down, and kills it after 10 seconds if it does not.', use: 'To stop the app cleanly.', parts: [['docker stop', 'Stop it.']] },
      { id: 'rm', cmd: 'docker rm web', title: 'Remove a container', what: 'Deletes a stopped container.', use: 'So the name can be used again.', parts: [['docker rm', 'Remove it.']], tips: ['-f removes a running one by force.'] },
      { id: 'inspect', cmd: 'docker inspect web', title: 'Show everything about it', what: 'Prints detailed JSON: ports, mounts, environment, health, IP address.', use: 'When you need a fact that docker ps does not show.', parts: [['docker inspect', 'Show details.']], tips: ['Add --format to pick one field.'] },
      { id: 'stats', cmd: 'docker stats', title: 'Watch resource use', what: 'Live CPU, memory and network use for each container.', use: 'To find a container that eats memory.', parts: [['docker stats', 'Live view. Ctrl+C to leave.']] },
    ],
  },
  {
    id: 'clean',
    tool: 'Cleaning up',
    title: 'Free disk space',
    blurb: 'Docker keeps old images and stopped containers until you remove them.',
    commands: [
      { id: 'df', cmd: 'docker system df', title: 'See what uses space', what: 'A summary of the disk used by images, containers, volumes and build cache.', use: 'Before cleaning, to see what is big.', parts: [['system df', 'Disk usage.']] },
      { id: 'prune', cmd: 'docker system prune', title: 'Remove unused things', what: 'Deletes stopped containers, unused networks and dangling images.', use: 'A routine tidy-up.', parts: [['system prune', 'Clean up unused objects.']], careful: 'Add -a to remove every unused image, and --volumes to remove unused volumes. A volume may hold data you want.' },
      { id: 'builder', cmd: 'docker builder prune', title: 'Clear the build cache', what: 'Deletes cached build layers.', use: 'When the cache grows large.', parts: [['builder prune', 'Clean the build cache.']], tips: ['The next build will be slow, because nothing is cached.'] },
    ],
  },
  {
    id: 'registry',
    tool: 'Registries',
    title: 'Log in and share',
    blurb: 'Talking to Docker Hub or another registry.',
    commands: [
      { id: 'login', cmd: 'docker login', title: 'Log in to a registry', what: 'Asks for a username and password (or an access token) with a hidden prompt, and saves the login.', use: 'Before docker push, or to pull a private image.', parts: [['docker login', 'Log in to Docker Hub. Add an address to use another registry.']], tips: ['Use an access token from your account settings, not your account password.'], careful: 'Do not use -p PASSWORD. It would show in your shell history and the process list.' },
      { id: 'logout', cmd: 'docker logout', title: 'Log out', what: 'Removes the saved login from this machine.', use: 'On a shared machine, after you finish.', parts: [['docker logout', 'Forget the login.']] },
    ],
  },
];

/* ===================================================================== *
 *  Compose
 * ===================================================================== */

const DK_COMPOSE_WORDS = [
  ['Service', 'One container definition in a compose file, such as web or db.'],
  ['Compose', 'A tool that starts several containers together from one YAML file.'],
  ['Network', 'Compose makes a private one. Services reach each other by service name.'],
  ['depends_on', 'Start this service after another one.'],
];

const DK_COMPOSE_GROUPS = [
  {
    id: 'file',
    tool: 'The file',
    kind: 'yaml',
    title: 'What a compose file looks like',
    blurb: 'Compose describes a whole stack in one file called compose.yaml.',
    commands: [
      {
        id: 'shape',
        cmd: `services:
  web:
    build: .
    ports:
      - "8000:8000"
  db:
    image: postgres:17-alpine
    volumes:
      - dbdata:/var/lib/postgresql/data

volumes:
  dbdata:`,
        title: 'The shape of the file',
        what: 'A services map (one entry per container) and, below it, any named volumes.',
        use: 'The base of every compose file.',
        parts: [['services:', 'The list of containers.'], ['web / db', 'Service names. They are also host names inside the private network.'], ['build: .', 'Build the image from the Dockerfile in this folder.'], ['image:', 'Use a ready-made image.'], ['volumes: (bottom)', 'Declares the named volumes that services use.']],
        tips: ['Do not write a "version:" line. Current Compose ignores it and prints a warning.', 'The file can be named compose.yaml or docker-compose.yml.'],
      },
      {
        id: 'ports',
        cmd: `ports:
  - "8080:80"
  - "127.0.0.1:5432:5432"`,
        title: 'ports',
        what: 'Opens a container port on your machine.',
        use: 'To reach a service from your browser or tools.',
        parts: [['"8080:80"', 'Machine port 8080 to container port 80. Always in quotes.'], ['127.0.0.1:...', 'Open it for this machine only. Use it for databases.']],
        careful: 'A database port published without 127.0.0.1 is open to the whole network.',
      },
      {
        id: 'env',
        cmd: `environment:
  DB_PASSWORD: \${DB_PASSWORD:?set DB_PASSWORD in .env}`,
        title: 'environment and .env',
        what: 'Sets variables inside the container. Compose fills the \${...} parts from the .env file next to the compose file.',
        use: 'Keep passwords out of the compose file, so you can commit it.',
        parts: [['\${DB_PASSWORD}', 'Replaced by the value from .env.'], [':?message', 'Stop with this message if the variable is missing or empty.'], [':-default', 'Use this default instead, if it is missing.']],
        tips: ['Put .env in .gitignore. Commit a .env.example with fake values.'],
      },
      {
        id: 'volumes',
        cmd: `volumes:
  - dbdata:/var/lib/postgresql/data
  - ./config/app.conf:/etc/app.conf:ro`,
        title: 'volumes',
        what: 'Attaches storage to a service.',
        use: 'Keep database files, or share a config file from your folder.',
        parts: [['dbdata:/...', 'A named volume. Docker manages it. Declare it under the top-level volumes:.'], ['./config/app.conf:...', 'A file or folder from your project (a bind mount).'], [':ro', 'Read-only inside the container.']],
      },
    ],
  },
  {
    id: 'order',
    tool: 'Order and health',
    kind: 'yaml',
    title: 'Starting in the right order',
    blurb: 'A database that has started is not a database that is ready.',
    commands: [
      {
        id: 'depends',
        cmd: `depends_on:
  db:
    condition: service_healthy`,
        title: 'depends_on with a condition',
        what: 'Waits for another service to be healthy, not merely started.',
        use: 'Stops the app crashing at start-up because the database is not ready.',
        parts: [['depends_on', 'This service needs the ones listed.'], ['condition: service_healthy', 'Wait until its health check passes.']],
        tips: ['It only works if that service has a healthcheck.'],
      },
      {
        id: 'healthcheck',
        cmd: `healthcheck:
  test: ["CMD-SHELL", "pg_isready -U $\${POSTGRES_USER} -d $\${POSTGRES_DB}"]
  interval: 10s
  timeout: 5s
  retries: 5`,
        title: 'healthcheck',
        what: 'A command Compose runs inside the container on a timer, to see whether the service is ready.',
        use: 'For databases and anything others wait for.',
        parts: [['test', 'The command. CMD-SHELL means "run it through a shell".'], ['$\${...}', 'Two dollar signs stop Compose filling the value. The shell inside the container does it.'], ['interval / timeout / retries', 'How often, how long one check may take, and how many failures mean unhealthy.']],
      },
      {
        id: 'restart',
        cmd: 'restart: unless-stopped',
        title: 'restart',
        what: 'What to do when a container stops.',
        use: 'To start again after a crash or a reboot.',
        parts: [['no', 'Never restart (the default).'], ['on-failure', 'Restart only after a crash.'], ['unless-stopped', 'Always, unless you stopped it yourself.'], ['always', 'Always, even after you stopped it, when Docker restarts.']],
      },
    ],
  },
  {
    id: 'cmds',
    tool: 'Commands',
    title: 'docker compose commands',
    blurb: 'Compose is two words: docker compose. The old docker-compose command is retired.',
    commands: [
      { id: 'up', cmd: 'docker compose up -d --build', title: 'Start everything', what: 'Builds images that need it, then creates and starts every service.', use: 'The command you run most.', parts: [['up', 'Create and start.'], ['-d', 'In the background.'], ['--build', 'Rebuild your images first.']] },
      { id: 'ps', cmd: 'docker compose ps', title: 'See the state', what: 'Lists the services, with their status and ports.', use: 'To check everything is running and healthy.', parts: [['ps', 'List services.']] },
      { id: 'logs', cmd: 'docker compose logs -f web', title: 'Read logs', what: 'Shows the logs of one service, or all if you name none.', use: 'When something fails to start.', parts: [['logs', 'Show logs.'], ['-f', 'Follow new lines.'], ['web', 'The service. Leave it out for all.']] },
      { id: 'exec', cmd: 'docker compose exec db psql -U appuser appdb', title: 'Run a command inside a service', what: 'Runs a command in a running service. Here, the PostgreSQL client.', use: 'To open a database prompt or a shell.', parts: [['exec', 'Run in a running service.'], ['db', 'The service.'], ['psql -U appuser appdb', 'The command.']] },
      { id: 'down', cmd: 'docker compose down', title: 'Stop and remove', what: 'Stops and removes the containers and the network. Volumes stay.', use: 'To tear the stack down and start clean.', parts: [['down', 'Stop and remove.']], careful: 'down -v also deletes the volumes, so your database is gone.' },
      { id: 'config', cmd: 'docker compose config', title: 'Check the file', what: 'Reads the compose file and .env, fills in every variable and prints the result, or an error.', use: 'To catch typos and missing variables before starting.', parts: [['config', 'Validate and print.']], tips: ['It prints passwords in clear text. Do not paste its output anywhere public.'] },
    ],
  },
];

/* ===================================================================== *
 *  Errors
 * ===================================================================== */

const DK_ERROR_WORDS = [
  ['Daemon', 'The Docker engine running in the background. The command talks to it.'],
  ['Exit code', 'A number a program returns when it ends. 0 is success.'],
  ['OOM', 'Out of memory. The system kills a program that uses more than it is allowed.'],
];

const DK_ERROR_GROUPS = [
  {
    id: 'setup',
    tool: 'Setup',
    kind: 'log',
    title: 'Docker itself will not work',
    blurb: 'Problems before your app is even involved.',
    commands: [
      { id: 'daemon', cmd: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?', title: 'Cannot connect to the daemon', what: 'The command cannot reach the Docker engine.', use: 'The engine is stopped, or (on Windows and Mac) Docker Desktop is not open.', parts: [['Cannot connect', 'The command could not reach the engine.'], ['docker.sock', 'The file the command uses to talk to it.']], tips: ['Linux: sudo systemctl start docker, then check with sudo systemctl status docker.', 'Windows or Mac: open Docker Desktop and wait until it says running.'] },
      { id: 'perm', cmd: 'permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock', title: 'Permission denied on the socket', what: 'The engine is running, but your user is not allowed to talk to it.', use: 'A fresh Linux install, using a normal user.', parts: [['permission denied', 'Your user lacks rights on docker.sock.']], tips: ['Quick: put sudo in front of the command.', 'Lasting: sudo usermod -aG docker $USER, then log out and in again.'], careful: 'Being in the docker group is nearly the same as being root on that machine. Do it only on machines you trust.' },
      { id: 'notfound', cmd: 'docker: command not found', title: 'docker: command not found', what: 'Docker is not installed, or not on your PATH.', use: 'A new VM.', parts: [['command not found', 'The shell cannot find a program called docker.']], tips: ['Install it from docs.docker.com/engine/install, then run docker version.'] },
    ],
  },
  {
    id: 'build',
    tool: 'Building',
    kind: 'log',
    title: 'The build fails',
    blurb: 'Read upward from the last line. The step that failed is printed just above the error.',
    commands: [
      { id: 'nofile', cmd: 'failed to read dockerfile: open Dockerfile: no such file or directory', title: 'No Dockerfile', what: 'Docker looked in the folder and found no file called Dockerfile.', use: 'Running docker build from the wrong folder, or a file named dockerfile.txt.', parts: [['open Dockerfile', 'It tried to open a file with that exact name.']], tips: ['Run ls to see where you are. The name is case-sensitive.', 'Windows Notepad may add .txt. Save with the type "All files".'] },
      { id: 'copyfail', cmd: 'failed to compute cache key: "/requirements.txt" not found: not found', title: 'COPY source not found', what: 'A COPY line names a file that is not in the build context.', use: 'The file is missing, in a different folder, or listed in .dockerignore.', parts: [['/requirements.txt', 'The file COPY could not find.']], tips: ['Check the name and the folder: ls.', 'Look in .dockerignore. A pattern there may hide it.', 'The path is relative to where you run docker build, not to the Dockerfile.'] },
      { id: 'pull', cmd: 'pull access denied for myapp, repository does not exist or may require authorization', title: 'Pull access denied', what: 'Docker tried to download an image and was refused.', use: 'A typo in a FROM line, an image that does not exist, or a private image without docker login.', parts: [['pull access denied', 'The registry said no.']], tips: ['Check the spelling of the image and the tag.', 'For a private image, run docker login first.'] },
      { id: 'manifest', cmd: 'manifest for python:3.99-slim not found: manifest unknown', title: 'Manifest unknown', what: 'The image exists but that tag does not.', use: 'A made-up or retired version.', parts: [['manifest unknown', 'No such tag.']], tips: ['Look at the Tags tab of the image on hub.docker.com.'] },
      { id: 'exit', cmd: 'process "/bin/sh -c pip install -r requirements.txt" did not complete successfully: exit code: 1', title: 'A RUN step failed', what: 'The command in a RUN line returned an error.', use: 'A package that will not install, a typo, or a missing library.', parts: [['/bin/sh -c ...', 'The command that failed.'], ['exit code: 1', 'It ended with an error. The real message is in the lines just above.']], tips: ['Scroll up: the cause is printed before this line.', 'Compile errors (gcc not found, Python.h) mean a system library is missing. Install it with apt-get in the build stage.'] },
      { id: 'apt', cmd: 'E: Unable to locate package libpq-dev', title: 'apt cannot find a package', what: 'The package list is old, or the name is wrong.', use: 'apt-get install on its own line, with a stale cached update.', parts: [['Unable to locate package', 'Not in the list.']], tips: ['Put apt-get update and apt-get install in the same RUN.', 'Alpine images use apk add, not apt-get.'] },
      { id: 'lock', cmd: 'npm error The `npm ci` command can only install with an existing package-lock.json', title: 'npm ci needs package-lock.json', what: 'npm ci refuses to run without a lock file.', use: 'The lock file is missing, or is hidden by .dockerignore.', parts: [['npm ci', 'A strict install that follows the lock file exactly.']], tips: ['Run npm install on your machine once to create package-lock.json, and commit it.'] },
    ],
  },
  {
    id: 'run',
    tool: 'Running',
    kind: 'log',
    title: 'The container starts, then fails',
    blurb: 'Start with docker logs NAME, then docker ps -a.',
    commands: [
      { id: 'exited', cmd: 'STATUS: Exited (1) 3 seconds ago', title: 'Container exits at once', what: 'The command in CMD ended, usually with an error, so the container stopped.', use: 'A crash at start-up, or a command that finishes (a script) and is not a server.', parts: [['Exited (1)', 'It stopped with an error.'], ['Exited (0)', 'It finished normally. The program simply ended.']], tips: ['docker logs NAME shows why.', 'A container lives only as long as its main process. A web server must keep running.'] },
      { id: 'bind', cmd: 'Error response from daemon: driver failed programming external connectivity: Bind for 0.0.0.0:8080 failed: port is already allocated', title: 'Port is already allocated', what: 'Something on your machine already uses that port.', use: 'An old container, or another program.', parts: [['Bind for 0.0.0.0:8080', 'The machine port you asked for.'], ['already allocated', 'Taken.']], tips: ['docker ps shows containers using it. Stop the old one.', 'Or use another machine port: -p 8081:8080.'] },
      { id: 'name', cmd: 'docker: Error response from daemon: Conflict. The container name "/web" is already in use', title: 'Container name already in use', what: 'A container called web already exists, running or stopped.', use: 'Running the same docker run command twice.', parts: [['Conflict', 'The name is taken.']], tips: ['docker rm -f web, then run again.', 'Add --rm to one-off containers, so they do not linger.'] },
      { id: 'refused', cmd: 'curl: (7) Failed to connect to localhost port 8080: Connection refused', title: 'Connection refused', what: 'Nothing is answering on that port.', use: 'The container is not running, the port is not published, or the app listens only on localhost inside.', parts: [['Connection refused', 'No program accepted the connection.']], tips: ['docker ps: is it Up? Does the PORTS column show 0.0.0.0:8080->8080?', 'Make the app listen on 0.0.0.0, not 127.0.0.1.', 'Check the container port in -p matches the port the app really uses.'] },
      { id: 'empty', cmd: 'curl: (52) Empty reply from server', title: 'Empty reply from server', what: 'The connection opened, but the app closed it without answering.', use: 'The -p container port points at the wrong port, or the app is still starting.', parts: [['Empty reply', 'Something accepted the connection and hung up.']], tips: ['Wait a few seconds and try again.', 'Check docker logs.'] },
      { id: 'oom', cmd: 'Exited (137)', title: 'Exit code 137 (killed)', what: 'The container was killed from outside, most often for using too much memory.', use: 'A memory limit that is too small, or an app that leaks.', parts: [['137', '128 + 9: the process received SIGKILL.']], tips: ['docker inspect NAME shows "OOMKilled": true if memory was the cause.', 'For Java, set -XX:MaxRAMPercentage so it respects the limit.'] },
      { id: 'unhealthy', cmd: 'STATUS: Up 2 minutes (unhealthy)', title: 'Container is unhealthy', what: 'The container runs, but its health check keeps failing.', use: 'The health address does not exist, or the app is not ready.', parts: [['unhealthy', 'The HEALTHCHECK command returned an error three times in a row.']], tips: ['See the last results: docker inspect --format "{{json .State.Health}}" NAME', 'Run the same check by hand inside: docker exec NAME wget -qO- http://127.0.0.1:PORT/health'] },
      { id: 'exec', cmd: 'exec /app: no such file or directory', title: 'exec ...: no such file or directory', what: 'The file exists, but cannot run. Often it was built for the wrong system.', use: 'A binary built on a Mac with an Apple chip, then run on an Intel server (or the reverse), or a shell script with Windows line endings.', parts: [['exec /app', 'The program Docker tried to start.']], tips: ['Build for the right platform: docker build --platform linux/amd64 -t NAME .', 'Scripts saved on Windows need Unix line endings (LF, not CRLF).'] },
    ],
  },
  {
    id: 'compose',
    tool: 'Compose',
    kind: 'log',
    title: 'Compose problems',
    blurb: 'Run docker compose config first: it catches most of these without starting anything.',
    commands: [
      { id: 'var', cmd: 'error while interpolating services.db.environment.POSTGRES_PASSWORD: required variable DB_PASSWORD is missing a value: set DB_PASSWORD in .env', title: 'Required variable is missing', what: 'The compose file asks for a variable that .env does not give.', use: 'You skipped cp .env.example .env, or left the value empty.', parts: [['required variable', 'A ${NAME:?message} in the file.'], ['DB_PASSWORD', 'The variable to set.']], tips: ['cp .env.example .env, then edit the values.', '.env must be in the same folder you run docker compose from.'] },
      { id: 'yaml', cmd: 'yaml: line 12: did not find expected key', title: 'YAML error', what: 'The file is not valid YAML. Usually wrong indentation.', use: 'A tab, or a line indented one space too far or too little.', parts: [['line 12', 'Look here, and at the line above.']], tips: ['YAML allows spaces only, never tabs.', 'Lines that belong together must start in the same column.'] },
      { id: 'dbconn', cmd: 'connection to server at "db" (172.18.0.2), port 5432 failed: Connection refused', title: 'App cannot reach the database', what: 'The app started before the database was ready, or uses the wrong address.', use: 'No health check on db, or the app tries localhost.', parts: [['"db"', 'The service name. Right: inside Compose it is the host name.'], ['Connection refused', 'The database was not accepting connections yet.']], tips: ['Add a healthcheck to db, and depends_on with condition: service_healthy.', 'Inside a container, "localhost" means that container itself. Use the service name.'] },
      { id: 'auth', cmd: 'FATAL: password authentication failed for user "appuser"', title: 'Password authentication failed', what: 'The database is up, but refuses the login.', use: 'You changed the password in .env after the database was first created. The database keeps the old one in its volume.', parts: [['password authentication failed', 'Wrong password for that user.']], tips: ['The POSTGRES_PASSWORD setting only applies when the data folder is empty.', 'For a throw-away setup: docker compose down -v (deletes the data), then up again.'], careful: 'down -v deletes the database. Do not do it on data you need.' },
      { id: 'orphan', cmd: 'WARN[0000] Found orphan containers ([myproject-old-1]) for this project', title: 'Orphan containers', what: 'Containers from a service you removed from the file are still there.', use: 'After you rename or delete a service.', parts: [['orphan', 'Not in the file any more.']], tips: ['docker compose up -d --remove-orphans cleans them up.'] },
    ],
  },
];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = {
  DK_CONCEPT_GROUPS, DK_CONCEPT_WORDS, DK_INSTR_GROUPS, DK_INSTR_WORDS,
  DK_COMMAND_GROUPS, DK_COMMAND_WORDS, DK_COMPOSE_GROUPS, DK_COMPOSE_WORDS,
  DK_ERROR_GROUPS, DK_ERROR_WORDS,
};
