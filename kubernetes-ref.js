'use strict';

/*
  kubernetes-ref.js — five Kubernetes reference pages: concepts, kubectl
  commands, manifest fields, statuses and errors.

  Same shape as docker-ref.js. A group with a `kind` shows its examples as a
  code block. A group without one shows single-line commands.
*/

/* ===================================================================== *
 *  Concepts
 * ===================================================================== */

const KS_CONCEPT_WORDS = [
  ['Cluster', 'A set of machines (nodes) that Kubernetes manages as one.'],
  ['Node', 'One machine in the cluster, real or virtual. Pods run on nodes.'],
  ['Pod', 'The smallest thing Kubernetes runs: one or more containers that share a network address.'],
  ['Deployment', 'Keeps a set number of identical pods running, and updates them safely.'],
  ['Service', 'A steady address in front of pods that come and go.'],
  ['Namespace', 'A separate area inside a cluster, for one team or app.'],
  ['Label', 'A key=value tag on an object, used to find and group objects.'],
  ['Manifest', 'A YAML file that describes objects you want.'],
];

const KS_CONCEPT_GROUPS = [
  {
    id: 'idea',
    tool: 'The idea',
    kind: 'text',
    title: 'The idea: describe it, and Kubernetes keeps it true',
    blurb: 'You do not start containers by hand. You describe what you want, and Kubernetes works to make it so, and to keep it so.',
    commands: [
      {
        id: 'desired',
        cmd: `You write:   "I want 3 copies of myapp:1.0"
Kubernetes:  looks at what is running
             starts or stops pods until there are exactly 3
             keeps checking, forever`,
        title: 'Desired state',
        what: 'You declare the result. Kubernetes does the steps, and keeps doing them.',
        use: 'This one idea explains most of Kubernetes. A pod dies and comes back by itself, because 2 is not 3.',
        parts: [['desired state', 'What your YAML says should exist.'], ['actual state', 'What really exists right now.'], ['controller', 'The program that compares the two and fixes the difference.']],
        tips: ['This is the same idea as Argo CD, one level up: Argo CD makes the cluster match Git, and Kubernetes makes the pods match the cluster’s objects.'],
      },
      {
        id: 'layers',
        cmd: `Deployment  →  ReplicaSet  →  Pods  →  Containers
(you write)    (made for you)  (run on nodes)`,
        title: 'Deployment, ReplicaSet, Pod',
        what: 'You write a Deployment. It creates a ReplicaSet, which creates the pods. Each pod holds your container.',
        use: 'Knowing the chain tells you where to look. A pod problem: describe the pod. An update problem: look at the ReplicaSets.',
        parts: [['Deployment', 'The plan, and how to update it.'], ['ReplicaSet', 'Keeps the right number of identical pods. One for each version.'], ['Pod', 'One running copy.']],
        tips: ['A rolling update makes a new ReplicaSet and slowly moves pods from the old one to it.', 'Delete a pod by hand and the ReplicaSet makes a new one at once.'],
      },
      {
        id: 'ephemeral',
        cmd: 'Pod web-7d9f-abcde  →  deleted  →  Pod web-7d9f-fghij (new name, new IP)',
        title: 'Pods are temporary',
        what: 'A pod is never repaired. If it fails, it is replaced by a new one with a new name and a new IP address.',
        use: 'Never rely on a pod’s name or IP, and never keep data only inside a pod.',
        parts: [['new name', 'Pod names end in a random part.'], ['new IP', 'The address changes. That is what Services are for.']],
        tips: ['Keep data in a PersistentVolume, or outside the cluster in a database.'],
      },
    ],
  },
  {
    id: 'network',
    tool: 'Networking',
    kind: 'text',
    title: 'How traffic reaches your app',
    blurb: 'Pods have changing addresses. These objects give traffic a steady path.',
    commands: [
      {
        id: 'path',
        cmd: `Internet → Ingress (host/path rules) → Service (steady name) → Pods`,
        title: 'The path of a request',
        what: 'An Ingress picks a Service by web address. The Service picks a healthy pod by label.',
        use: 'When something is unreachable, test each step in turn, from the pod outward.',
        parts: [['Ingress', 'Routes by host name and path. Needs an ingress controller.'], ['Service', 'A fixed name and IP that spreads traffic across matching pods.'], ['Pod', 'Only pods that are Ready receive traffic.']],
        tips: ['kubectl get endpointslice -l kubernetes.io/service-name=NAME shows which pod addresses a Service has. An empty ENDPOINTS column means no ready pod matches. The older "endpoints" object is deprecated.'],
      },
      {
        id: 'labels',
        cmd: `# the Service
selector:
  app: myapp
# the pod
labels:
  app: myapp`,
        title: 'Labels connect things',
        what: 'A Service finds its pods, and a Deployment finds its ReplicaSet, only by matching labels.',
        use: 'A one-letter difference in a label and nothing connects, with no error message.',
        parts: [['selector', 'The labels to look for.'], ['labels', 'The labels an object carries.']],
        careful: 'A Service whose selector matches no pod is not an error. It just has no endpoints, and nothing answers.',
      },
      {
        id: 'dns',
        cmd: 'http://myapp.shop.svc.cluster.local',
        title: 'Names inside the cluster',
        what: 'Every Service gets a DNS name. Pods use it instead of an IP address.',
        use: 'Point your app at a database by its Service name.',
        parts: [['myapp', 'The Service name.'], ['shop', 'Its namespace.'], ['svc.cluster.local', 'The fixed ending.']],
        tips: ['In the same namespace, "myapp" alone is enough. From another namespace, use myapp.shop.'],
      },
    ],
  },
  {
    id: 'safe',
    tool: 'Running safely',
    kind: 'yaml',
    title: 'Keeping it healthy and safe',
    blurb: 'The ideas behind the settings the generators add.',
    commands: [
      {
        id: 'probes',
        cmd: `readinessProbe:   # ready for traffic?
livenessProbe:    # still alive?
startupProbe:     # finished starting?`,
        title: 'Probes',
        what: 'Checks Kubernetes runs against your app. Readiness decides who gets traffic. Liveness decides who is restarted.',
        use: 'Without a readiness probe, traffic goes to a pod that is still starting.',
        parts: [['readinessProbe', 'Failing means: no traffic for now. The pod is not restarted.'], ['livenessProbe', 'Failing again and again means: restart the container.'], ['startupProbe', 'Holds the other two off while a slow app starts.']],
        careful: 'A liveness probe that checks a database can restart every pod when the database is down, and make it worse.',
      },
      {
        id: 'requests',
        cmd: `resources:
  requests: {cpu: 100m, memory: 128Mi}
  limits:   {cpu: 500m, memory: 256Mi}`,
        title: 'Requests and limits',
        what: 'A request is the amount reserved. A limit is the most it may use.',
        use: 'The scheduler uses requests to pick a node. Limits stop one pod from taking everything.',
        parts: [['requests', 'Reserved. Pods that ask for more than any node has stay Pending.'], ['limits.cpu', 'Over it, the container is slowed down.'], ['limits.memory', 'Over it, the container is killed (OOMKilled).']],
        tips: ['Without requests, autoscaling by percent cannot work.'],
      },
      {
        id: 'rolling',
        cmd: `strategy:
  rollingUpdate:
    maxUnavailable: 0
    maxSurge: 1`,
        title: 'Rolling updates',
        what: 'A new version replaces the old one a few pods at a time.',
        use: 'Updates with no downtime. Roll back with kubectl rollout undo.',
        parts: [['maxUnavailable: 0', 'Never remove an old pod before a new one is ready.'], ['maxSurge: 1', 'May run one extra pod while updating.']],
        tips: ['This only works with a good readiness probe. Without it, "ready" means "started".'],
      },
      {
        id: 'secrets',
        cmd: 'kubectl create secret generic myapp-secret --from-file=DB_PASSWORD',
        title: 'ConfigMaps and Secrets',
        what: 'Settings live outside your image, in a ConfigMap. Passwords live in a Secret.',
        use: 'The same image runs in dev and prod with different settings.',
        parts: [['ConfigMap', 'Ordinary settings, stored as plain text.'], ['Secret', 'Values for passwords and keys. Stored base64-encoded, which is NOT encryption.']],
        careful: 'Never commit a Secret file to Git. Anyone with read access can decode it in one second. Create Secrets from a hidden prompt, as Stanza’s script does, or use a secrets tool.',
      },
    ],
  },
];

/* ===================================================================== *
 *  kubectl commands
 * ===================================================================== */

const KS_COMMAND_WORDS = [
  ['kubectl', 'The command-line tool for talking to a cluster. Say "kube-control" or "kube-cuddle".'],
  ['Context', 'A saved connection: which cluster, which user, which namespace.'],
  ['kubeconfig', 'The file (usually ~/.kube/config) that holds your contexts.'],
  ['Resource', 'A kind of object: pods, services, deployments...'],
];

const KS_COMMAND_GROUPS = [
  {
    id: 'look',
    tool: 'Look around',
    title: 'See what is there',
    blurb: 'Read-only commands. They are safe to run anywhere.',
    commands: [
      { id: 'nodes', cmd: 'kubectl get nodes', title: 'Check the connection', what: 'Lists the machines in the cluster and whether each is Ready.', use: 'The first command to run. If it works, kubectl can reach the cluster.', parts: [['get', 'List objects.'], ['nodes', 'The kind of object.']], tips: ['"connection refused" means the cluster is down or kubectl points at the wrong one: see kubectl config current-context.'] },
      { id: 'getpods', cmd: 'kubectl get pods -n shop -o wide', title: 'List pods', what: 'Shows each pod, whether it is ready, its status, restarts and age.', use: 'The command you run most.', parts: [['get pods', 'List pods.'], ['-n shop', 'In the namespace "shop".'], ['-o wide', 'More columns: the pod’s IP and the node it runs on.']], tips: ['-A means all namespaces.', '-l app=myapp lists only pods with that label.', '-w watches and prints changes.'] },
      { id: 'getall', cmd: 'kubectl get all -n shop', title: 'List the main objects', what: 'Shows pods, services, deployments and replica sets of a namespace together.', use: 'To get a picture of an app.', parts: [['all', 'A shortcut for the common kinds. It leaves out ConfigMaps, Secrets and Ingresses.']] },
      { id: 'describe', cmd: 'kubectl describe pod myapp-7d9f-abcde -n shop', title: 'Explain one object', what: 'Prints everything about an object, and its recent Events at the bottom.', use: 'When a pod will not start. The Events say why.', parts: [['describe', 'Show details.'], ['pod NAME', 'The kind and the name.']], tips: ['Scroll to the end: "Events" lists scheduling, image pulls, probe failures and kills.'] },
      { id: 'yaml', cmd: 'kubectl get deployment myapp -n shop -o yaml', title: 'See the full object', what: 'Prints the object as stored in the cluster, with all defaults and its status.', use: 'To see what Kubernetes really has.', parts: [['-o yaml', 'Print as YAML.'], ['-o json', 'Print as JSON, for scripts.']] },
      { id: 'top', cmd: 'kubectl top pods -n shop', title: 'CPU and memory use', what: 'Shows how much each pod uses right now.', use: 'To pick resource requests, or find a pod that eats memory.', parts: [['top', 'Live resource use.']], tips: ['It needs the metrics-server add-on.'] },
      { id: 'events', cmd: 'kubectl get events -n shop --sort-by=.lastTimestamp', title: 'Recent events', what: 'Lists what happened in the namespace, newest last.', use: 'When you do not know which object is failing.', parts: [['--sort-by=.lastTimestamp', 'Order by time.']] },
    ],
  },
  {
    id: 'change',
    tool: 'Create and change',
    title: 'Create, update and remove',
    blurb: 'Commands that change the cluster.',
    commands: [
      { id: 'apply', cmd: 'kubectl apply -f deployment.yaml', title: 'Apply a file', what: 'Creates what the file describes, or updates it if it exists.', use: 'The normal way to deploy. Run it again after each edit.', parts: [['apply', 'Make the cluster match the file.'], ['-f FILE', 'The file, or a folder of files.']], tips: ['--dry-run=client -o yaml prints what would be sent, without changing anything.', '--dry-run=server asks the cluster to check it for real.'] },
      { id: 'diff', cmd: 'kubectl diff -f deployment.yaml', title: 'See what would change', what: 'Compares the file with the cluster and prints the differences.', use: 'Before applying to something important.', parts: [['diff', 'Show differences.']] },
      { id: 'delete', cmd: 'kubectl delete -f deployment.yaml', title: 'Delete', what: 'Removes everything the file describes.', use: 'To clean up.', parts: [['delete', 'Remove.']], careful: 'kubectl delete namespace NAME removes everything inside it. Check the name twice.' },
      { id: 'scale', cmd: 'kubectl scale deployment myapp --replicas=5 -n shop', title: 'Change the number of copies', what: 'Sets the Deployment’s replica count right now.', use: 'A quick change.', parts: [['scale', 'Change the count.'], ['--replicas=5', 'The new number.']], tips: ['The file still says the old number. Edit the file too, or the next apply changes it back.'] },
      { id: 'setimage', cmd: 'kubectl set image deployment/myapp myapp=myuser/myapp:1.1 -n shop', title: 'Update the image', what: 'Changes the image of one container and starts a rolling update.', use: 'A quick release test.', parts: [['set image', 'Change an image.'], ['myapp=...', 'The container name, then the new image.']], tips: ['In real work, change the file in Git and apply it.'] },
      { id: 'edit', cmd: 'kubectl edit deployment myapp -n shop', title: 'Edit in an editor', what: 'Opens the live object in your editor. Saving applies the change.', use: 'Emergencies only.', parts: [['edit', 'Open for editing.']], careful: 'The change exists only in the cluster, not in your files. Argo CD will undo it.' },
    ],
  },
  {
    id: 'debug',
    tool: 'Debug',
    title: 'Find out why it is not working',
    blurb: 'Start with get, then describe, then logs.',
    commands: [
      { id: 'logs', cmd: 'kubectl logs deployment/myapp -n shop --tail=100 -f', title: 'Read logs', what: 'Prints what a container wrote.', use: 'When the app crashes or misbehaves.', parts: [['logs', 'Show output.'], ['deployment/myapp', 'Pick one pod of this Deployment.'], ['--tail=100', 'The last 100 lines.'], ['-f', 'Follow. Ctrl+C stops watching.']], tips: ['--previous shows the log of the container before the last crash. Use it for CrashLoopBackOff.', '-c NAME picks one container in a pod with several.'] },
      { id: 'exec', cmd: 'kubectl exec -it myapp-7d9f-abcde -n shop -- sh', title: 'Open a shell in a pod', what: 'Runs a command inside a running container. Here, a shell.', use: 'To look at files, environment variables or test the network from inside.', parts: [['exec', 'Run a command in a container.'], ['-it', 'Interactive, with a terminal.'], ['--', 'Everything after it is the command, not an option of kubectl.'], ['sh', 'The command.']], tips: ['Distroless images have no shell. Use kubectl debug.'] },
      { id: 'portforward', cmd: 'kubectl port-forward service/myapp 8080:80 -n shop', title: 'Reach a Service from your machine', what: 'Opens port 8080 on your machine and connects it to the Service.', use: 'To test an app without an Ingress.', parts: [['port-forward', 'Tunnel a port.'], ['8080:80', 'Your machine’s port : the Service’s port.']], tips: ['It runs until you press Ctrl+C.'] },
      { id: 'endpoints', cmd: 'kubectl get endpointslice -l kubernetes.io/service-name=myapp -n shop', title: 'Check what a Service points at', what: 'Lists the pod addresses behind a Service.', use: 'When a Service does not answer. An empty ENDPOINTS column means the selector matches no ready pod.', parts: [['endpointslice', 'The real pod addresses. It replaces the deprecated "endpoints" object.']] },
      { id: 'debug', cmd: 'kubectl debug -it myapp-7d9f-abcde -n shop --image=busybox:1.37 --target=myapp', title: 'Debug with a temporary container', what: 'Adds a throw-away container with tools to a running pod.', use: 'To debug an image that has no shell.', parts: [['debug', 'Start a debug container.'], ['--image', 'The image with the tools.'], ['--target', 'Share this container’s processes.']] },
    ],
  },
  {
    id: 'release',
    tool: 'Releases',
    title: 'Updates and rollbacks',
    blurb: 'Commands for Deployments.',
    commands: [
      { id: 'status', cmd: 'kubectl rollout status deployment/myapp -n shop', title: 'Wait for an update', what: 'Waits and reports until the update finishes, or fails.', use: 'In scripts: do not go on until the deploy has worked. Exit code 0 means success.', parts: [['rollout status', 'Watch an update.']] },
      { id: 'history', cmd: 'kubectl rollout history deployment/myapp -n shop', title: 'See past versions', what: 'Lists the revisions of a Deployment.', use: 'To find the one to go back to.', parts: [['rollout history', 'List revisions.']] },
      { id: 'undo', cmd: 'kubectl rollout undo deployment/myapp -n shop', title: 'Roll back', what: 'Goes back to the previous version.', use: 'An emergency exit after a bad release.', parts: [['rollout undo', 'Revert.'], ['--to-revision=3', 'Go to a specific revision.']], careful: 'Git still holds the bad version. Fix Git too, or the next apply brings it back.' },
      { id: 'restart', cmd: 'kubectl rollout restart deployment/myapp -n shop', title: 'Restart all pods', what: 'Replaces every pod, one by one, with no downtime.', use: 'To pick up a changed ConfigMap or Secret.', parts: [['rollout restart', 'Replace the pods.']] },
    ],
  },
  {
    id: 'config',
    tool: 'Connection',
    title: 'Clusters, contexts and namespaces',
    blurb: 'Which cluster is kubectl talking to?',
    commands: [
      { id: 'ctx', cmd: 'kubectl config current-context', title: 'Which cluster am I on?', what: 'Prints the name of the current context.', use: 'Before any change. Many mistakes are the right command on the wrong cluster.', parts: [['current-context', 'The connection in use.']] },
      { id: 'ctxlist', cmd: 'kubectl config get-contexts', title: 'List connections', what: 'Shows every saved context, with a * on the current one.', use: 'When you work with more than one cluster.', parts: [['get-contexts', 'List contexts.']] },
      { id: 'usectx', cmd: 'kubectl config use-context my-cluster', title: 'Switch cluster', what: 'Makes another context the current one.', use: 'To move between dev and production.', parts: [['use-context', 'Switch.']] },
      { id: 'setns', cmd: 'kubectl config set-context --current --namespace=shop', title: 'Set a default namespace', what: 'Makes later commands use this namespace when you leave out -n.', use: 'To save typing.', parts: [['--current', 'Change the context in use.'], ['--namespace=shop', 'The default.']] },
      { id: 'canI', cmd: 'kubectl auth can-i create deployments -n shop', title: 'Check a permission', what: 'Answers yes or no: may I do this?', use: 'When you get "forbidden".', parts: [['auth can-i', 'Ask about permissions.'], ['create deployments', 'The action and the kind.']] },
    ],
  },
];

/* ===================================================================== *
 *  Manifest fields
 * ===================================================================== */

const KS_FIELD_WORDS = [
  ['apiVersion', 'Which version of the Kubernetes API the object belongs to, such as apps/v1.'],
  ['kind', 'The type of object: Deployment, Service...'],
  ['metadata', 'The object’s name, namespace and labels.'],
  ['spec', 'What you WANT. Kubernetes fills in status with what is true.'],
];

const KS_FIELD_GROUPS = [
  {
    id: 'top',
    tool: 'Every object',
    kind: 'yaml',
    title: 'The parts every object has',
    blurb: 'Whatever the kind, an object starts this way.',
    commands: [
      {
        id: 'skeleton',
        cmd: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: myapp
  namespace: shop
  labels:
    app: myapp
spec:
  replicas: 2`,
        title: 'The four top-level parts',
        what: 'apiVersion and kind say what it is. metadata names it. spec says what you want.',
        use: 'Every manifest you will ever write.',
        parts: [['apiVersion', 'Version of the API group. apps/v1 for Deployments, v1 for Pods and Services, batch/v1 for Jobs.'], ['kind', 'The type.'], ['metadata.name', 'Required. Lowercase letters, digits, - and . only.'], ['metadata.namespace', 'Optional. Defaults to "default".'], ['spec', 'The wanted state. Its contents depend on the kind.']],
        tips: ['A Deployment’s apiVersion is apps/v1. The old extensions/v1beta1 and apps/v1beta1 were removed.'],
      },
      {
        id: 'labels',
        cmd: `metadata:
  labels:
    app: myapp
    tier: web
  annotations:
    owner: "platform-team"`,
        title: 'labels and annotations',
        what: 'Labels are tags that Kubernetes uses to find and group objects. Annotations are notes for tools and people.',
        use: 'Labels: connect a Service to pods. Annotations: settings for add-ons, such as cert-manager.',
        parts: [['labels', 'Short key=value pairs. Selectors match on them.'], ['annotations', 'Any text. Never used for selecting.']],
      },
      {
        id: 'multi',
        cmd: `kind: Deployment
# ...
---
kind: Service
# ...`,
        title: 'Several objects in one file',
        what: 'A line with three dashes starts a new object.',
        use: 'Keep a Deployment and its Service together.',
        parts: [['---', 'The separator.']],
        tips: ['kubectl apply -f creates them in the order they appear.'],
      },
    ],
  },
  {
    id: 'workload',
    tool: 'Deployment',
    kind: 'yaml',
    title: 'Inside a Deployment',
    blurb: 'The fields of a Deployment, and of the pod it describes.',
    commands: [
      {
        id: 'selector',
        cmd: `spec:
  selector:
    matchLabels:
      app: myapp
  template:
    metadata:
      labels:
        app: myapp`,
        title: 'selector and template labels',
        what: 'The selector says which pods belong to the Deployment. The template says what those pods look like.',
        use: 'They must agree.',
        parts: [['selector.matchLabels', 'The labels to look for.'], ['template.metadata.labels', 'The labels each new pod gets. They must include every label in the selector.']],
        careful: 'If they differ, Kubernetes refuses the file: "selector does not match template labels". The selector cannot be changed after the Deployment is made.',
      },
      {
        id: 'container',
        cmd: `containers:
  - name: myapp
    image: myuser/myapp:1.0
    ports:
      - name: http
        containerPort: 8080
    env:
      - name: LOG_LEVEL
        value: "info"`,
        title: 'containers',
        what: 'The programs in the pod. Each has a name, an image, ports and settings.',
        use: 'Every workload.',
        parts: [['name', 'Unique in the pod.'], ['image', 'With a fixed tag. Never :latest.'], ['containerPort', 'Documents the port. It does not open or close anything.'], ['env', 'Environment variables, written out one by one.']],
        tips: ['envFrom loads all entries of a ConfigMap or Secret at once.'],
      },
      {
        id: 'envfrom',
        cmd: `envFrom:
  - configMapRef:
      name: myapp-config
  - secretRef:
      name: myapp-secret`,
        title: 'envFrom',
        what: 'Turns every entry of a ConfigMap or Secret into an environment variable.',
        use: 'Keep settings and passwords out of the Deployment file.',
        parts: [['configMapRef', 'Take them from a ConfigMap.'], ['secretRef', 'Take them from a Secret.']],
        careful: 'Pods read these when they start. After changing a ConfigMap or Secret, run kubectl rollout restart.',
      },
      {
        id: 'probe',
        cmd: `readinessProbe:
  httpGet:
    path: /healthz
    port: http
  initialDelaySeconds: 5
  periodSeconds: 10
  failureThreshold: 3`,
        title: 'probes',
        what: 'A check Kubernetes runs on the container.',
        use: 'Decide who gets traffic, and who is restarted.',
        parts: [['httpGet', 'Ask over HTTP. Success is a code from 200 to 399. Others: tcpSocket, exec.'], ['port: http', 'A port name or number.'], ['initialDelaySeconds', 'Wait before the first check.'], ['periodSeconds', 'Time between checks.'], ['failureThreshold', 'Failures in a row that count as "not ok".']],
      },
      {
        id: 'sc',
        cmd: `securityContext:
  runAsNonRoot: true
  runAsUser: 10001
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: ["ALL"]
  seccompProfile:
    type: RuntimeDefault`,
        title: 'securityContext',
        what: 'Limits what the container’s process may do.',
        use: 'Every container, to reduce what an attacker could do after a break-in.',
        parts: [['runAsNonRoot', 'Refuse to start if the user would be root.'], ['runAsUser', 'A number. A name such as "node" cannot be checked.'], ['allowPrivilegeEscalation', 'false: no gaining of extra rights.'], ['readOnlyRootFilesystem', 'The disk cannot be written. Give the app a writable volume where it needs one.'], ['capabilities.drop', 'Remove Linux powers. ALL removes them all.']],
        careful: 'privileged: true gives the container nearly full access to the node. Avoid it.',
      },
      {
        id: 'volumes',
        cmd: `volumeMounts:
  - name: tmp
    mountPath: /tmp
volumes:
  - name: tmp
    emptyDir: {}`,
        title: 'volumes and volumeMounts',
        what: 'volumes declares storage for the pod. volumeMounts puts it at a path inside a container.',
        use: 'Scratch space, config files, or persistent data.',
        parts: [['volumes', 'At pod level: what exists.'], ['volumeMounts', 'At container level: where it appears.'], ['name', 'Ties the two together.'], ['emptyDir', 'Empty scratch space that vanishes with the pod.']],
        tips: ['persistentVolumeClaim keeps data after the pod is gone.'],
      },
    ],
  },
  {
    id: 'other',
    tool: 'Service, Ingress, others',
    kind: 'yaml',
    title: 'Service, Ingress, CronJob',
    blurb: 'The fields that cause the most mistakes.',
    commands: [
      {
        id: 'svc',
        cmd: `spec:
  type: ClusterIP
  selector:
    app: myapp
  ports:
    - port: 80
      targetPort: 8080`,
        title: 'Service ports',
        what: 'port is where the Service listens. targetPort is the pod’s port it forwards to.',
        use: 'Every Service.',
        parts: [['type', 'ClusterIP: inside only. NodePort: also a port on each node. LoadBalancer: a cloud load balancer.'], ['selector', 'Labels of the pods to send to.'], ['port', 'The Service’s own port.'], ['targetPort', 'A number, or the name of a pod port.']],
      },
      {
        id: 'ing',
        cmd: `spec:
  ingressClassName: nginx
  rules:
    - host: app.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: myapp
                port:
                  number: 80`,
        title: 'Ingress rules',
        what: 'For a host name and a path, send traffic to a Service port.',
        use: 'To open a web app to users.',
        parts: [['ingressClassName', 'Which controller handles this.'], ['host', 'The name visitors type.'], ['pathType', 'Required. Prefix, Exact or ImplementationSpecific.'], ['backend.service', 'The Service name and port, in the same namespace.']],
      },
      {
        id: 'cron',
        cmd: `spec:
  schedule: "30 2 * * *"
  concurrencyPolicy: Forbid
  jobTemplate:
    spec:
      backoffLimit: 2
      template:
        spec:
          restartPolicy: OnFailure`,
        title: 'CronJob',
        what: 'A schedule, and the Job to make each time.',
        use: 'Backups, reports, clean-up.',
        parts: [['schedule', 'minute hour day month weekday. Read in the time zone set by timeZone.'], ['timeZone', 'A tz database name such as Etc/UTC or Asia/Kolkata. Leave it out and the controller’s own zone is used.'], ['concurrencyPolicy', 'Forbid skips a run if the last is still going.'], ['backoffLimit', 'Retries for a failed run.'], ['restartPolicy', 'Must be OnFailure or Never in a job.']],
      },
    ],
  },
];

/* ===================================================================== *
 *  Statuses
 * ===================================================================== */

const KS_STATUS_WORDS = [
  ['Phase', 'The broad state of a pod: Pending, Running, Succeeded, Failed.'],
  ['READY 1/1', 'How many containers in the pod are ready, out of how many it has.'],
  ['RESTARTS', 'How many times a container has been restarted.'],
  ['Event', 'A short message Kubernetes records when something happens to an object.'],
];

const KS_STATUS_GROUPS = [
  {
    id: 'good',
    tool: 'Healthy',
    kind: 'log',
    title: 'What a good pod looks like',
    blurb: 'The columns of kubectl get pods, and what they should say.',
    commands: [
      { id: 'running', cmd: 'NAME           READY   STATUS    RESTARTS   AGE\nmyapp-7d9f-ab  1/1     Running   0          5m', title: 'Running and 1/1', what: 'The container started and its readiness probe passes.', use: 'This is the goal.', parts: [['1/1', 'One of one containers ready.'], ['Running', 'The pod is on a node and its containers are started.'], ['RESTARTS 0', 'It has not crashed.']], tips: ['Running with 0/1 means started but not ready: read the readiness probe.'] },
      { id: 'completed', cmd: 'NAME            READY   STATUS      RESTARTS   AGE\nbackup-2893-xy  0/1     Completed   0          2h', title: 'Completed', what: 'A Job’s pod finished successfully and exited with code 0.', use: 'Normal for Jobs and CronJobs.', parts: [['Completed', 'It ran to the end.']] },
      { id: 'terminating', cmd: 'NAME           READY   STATUS        RESTARTS   AGE\nmyapp-7d9f-ab  1/1     Terminating   0          9m', title: 'Terminating', what: 'The pod is being shut down.', use: 'Normal during an update. It should end in under about 30 seconds.', parts: [['Terminating', 'Stop signal sent, waiting for the app to exit.']], tips: ['A pod stuck here for a long time usually ignores the stop signal, or its node is down.'] },
    ],
  },
  {
    id: 'waiting',
    tool: 'Waiting',
    kind: 'log',
    title: 'Not started yet',
    blurb: 'The pod exists, but nothing runs.',
    commands: [
      { id: 'pending', cmd: 'myapp-7d9f-ab  0/1  Pending  0  3m', title: 'Pending', what: 'The pod is accepted, but no node has been picked for it, or its image is not downloaded yet.', use: 'Normal for a few seconds. A problem if it stays.', parts: [['Pending', 'Not scheduled, or still preparing.']], tips: ['kubectl describe pod, then read Events. "Insufficient cpu" or "Insufficient memory" means no node has room for the requests.', '"unbound PersistentVolumeClaim" means its storage is not ready.', '"node(s) had untolerated taint" means the pod may not run on those nodes.'] },
      { id: 'creating', cmd: 'myapp-7d9f-ab  0/1  ContainerCreating  0  40s', title: 'ContainerCreating', what: 'The node is pulling the image and preparing volumes.', use: 'Normal for a short time, longer for big images.', parts: [['ContainerCreating', 'Getting ready to start.']], tips: ['Stuck here: Events may say a volume cannot be mounted, or a ConfigMap or Secret it needs does not exist.'] },
      { id: 'pullbackoff', cmd: 'myapp-7d9f-ab  0/1  ImagePullBackOff  0  2m', title: 'ImagePullBackOff', what: 'The image could not be downloaded, and Kubernetes is waiting longer before retrying. ErrImagePull is the same problem in its first moments.', use: 'A wrong image name or tag, a private image with no login, or no network.', parts: [['ImagePull', 'Downloading the image.'], ['BackOff', 'Waiting longer between tries.']], tips: ['Events show the real message: "not found", "unauthorized" or a timeout.', 'Private registry: add imagePullSecrets.'] },
      { id: 'cfgerr', cmd: 'myapp-7d9f-ab  0/1  CreateContainerConfigError  0  1m', title: 'CreateContainerConfigError', what: 'Kubernetes could not build the container’s settings.', use: 'A referenced ConfigMap or Secret does not exist, or runAsNonRoot is set with an image whose user is a name, not a number.', parts: [['ConfigError', 'The pod’s settings point at something that is missing or wrong.']], tips: ['kubectl describe pod shows the exact reason.', 'Create the missing ConfigMap or Secret, or set runAsUser to a number.'] },
    ],
  },
  {
    id: 'bad',
    tool: 'Failing',
    kind: 'log',
    title: 'Started, then failing',
    blurb: 'The container runs, then stops or is killed.',
    commands: [
      { id: 'crash', cmd: 'myapp-7d9f-ab  0/1  CrashLoopBackOff  6  8m', title: 'CrashLoopBackOff', what: 'The container starts, exits, and is restarted again and again, with longer pauses.', use: 'The most common problem. The app itself is failing.', parts: [['CrashLoop', 'Start, crash, start, crash.'], ['BackOff', 'Waiting longer each time, up to 5 minutes.'], ['RESTARTS 6', 'How many restarts so far.']], tips: ['kubectl logs POD --previous shows why the last run died.', 'Common causes: a missing environment variable, a wrong command, an app that cannot reach its database, or a failing liveness probe.'] },
      { id: 'oom', cmd: 'Last State: Terminated\n  Reason: OOMKilled\n  Exit Code: 137', title: 'OOMKilled', what: 'The container used more memory than its limit, so the kernel killed it.', use: 'A limit that is too low, or a memory leak.', parts: [['OOMKilled', 'Out of memory.'], ['137', 'Killed by a signal (128 + 9).']], tips: ['Raise the memory limit, or fix the leak. For Java, use -XX:MaxRAMPercentage.', 'kubectl top pods shows real use.'] },
      { id: 'error', cmd: 'myapp-7d9f-ab  0/1  Error  0  1m', title: 'Error', what: 'The container ended with a non-zero exit code.', use: 'A Job that failed, or a pod that will not be restarted.', parts: [['Error', 'It exited with a failure.']], tips: ['Read the logs: kubectl logs POD.'] },
      { id: 'evicted', cmd: 'myapp-7d9f-ab  0/1  Evicted  0  3h', title: 'Evicted', what: 'The node ran short of memory or disk and removed the pod.', use: 'Pods with no requests are removed first.', parts: [['Evicted', 'Removed by the node to protect itself.']], tips: ['Set requests and limits, so the scheduler places pods sensibly.', 'kubectl describe node shows the pressure.'] },
      { id: 'notready', cmd: 'myapp-7d9f-ab  0/1  Running  0  4m', title: 'Running but 0/1', what: 'The container runs, but the readiness probe fails, so no traffic is sent.', use: 'A wrong probe path or port, or an app that is slow to start.', parts: [['Running', 'The container is alive.'], ['0/1', 'But not ready.']], tips: ['kubectl describe pod shows "Readiness probe failed" with the real response.', 'Call the same path yourself: kubectl exec POD -- wget -qO- http://127.0.0.1:PORT/healthz.', 'A slow starter needs initialDelaySeconds or a startupProbe.'] },
    ],
  },
  {
    id: 'objects',
    tool: 'Other objects',
    kind: 'log',
    title: 'Deployments, Services and nodes',
    blurb: 'The columns of other get commands.',
    commands: [
      { id: 'deploy', cmd: 'NAME    READY   UP-TO-DATE   AVAILABLE   AGE\nmyapp   2/3     3            2           5m', title: 'Deployment READY, UP-TO-DATE, AVAILABLE', what: 'READY is ready pods out of the wanted number. UP-TO-DATE is pods on the newest version. AVAILABLE is pods serving traffic.', use: 'To follow an update.', parts: [['2/3', 'Two of three pods are ready.'], ['UP-TO-DATE 3', 'All three use the new version.'], ['AVAILABLE 2', 'Two are serving.']], tips: ['An update that stays stuck usually has a new pod that never becomes ready. Run kubectl rollout status, then describe that pod.'] },
      { id: 'noep', cmd: 'NAME    ENDPOINTS   AGE\nmyapp   <none>      2m', title: 'Endpoints <none>', what: 'The Service has no pod to send traffic to.', use: 'The selector matches no pod, or no matching pod is ready.', parts: [['<none>', 'Nothing behind the Service.']], tips: ['Compare the Service’s selector with the pods’ labels: kubectl get pods --show-labels.', 'If the labels match, the pods are not Ready.'] },
      { id: 'node', cmd: 'NAME    STATUS     ROLES    AGE\nnode-2  NotReady   <none>   12d', title: 'Node NotReady', what: 'The node has stopped reporting, or it is unhealthy.', use: 'A node that is down, out of resources, or lost its network.', parts: [['NotReady', 'Pods on it will be moved after a few minutes.']], tips: ['kubectl describe node shows the conditions: MemoryPressure, DiskPressure, PIDPressure.'] },
    ],
  },
];

/* ===================================================================== *
 *  Errors
 * ===================================================================== */

const KS_ERROR_WORDS = [
  ['Admission', 'Checks the cluster makes before saving an object. A refusal shows as an error from kubectl apply.'],
  ['RBAC', 'Role-based access control: who may do what.'],
  ['Taint', 'A mark on a node that keeps pods away unless they tolerate it.'],
];

const KS_ERROR_GROUPS = [
  {
    id: 'kubectl',
    tool: 'kubectl',
    kind: 'log',
    title: 'kubectl cannot do what you asked',
    blurb: 'Messages that appear in your terminal.',
    commands: [
      { id: 'refused', cmd: 'The connection to the server localhost:8080 was refused - did you specify the right host or port?', title: 'Connection refused', what: 'kubectl has no cluster to talk to, or the cluster is down.', use: 'No kubeconfig, a stopped minikube or kind cluster, or a VPN that is off.', parts: [['localhost:8080', 'The default when kubectl finds no configuration.']], tips: ['kubectl config current-context: is a cluster selected?', 'Start the cluster (minikube start) or copy the kubeconfig to ~/.kube/config.'] },
      { id: 'forbidden', cmd: 'Error from server (Forbidden): pods is forbidden: User "alice" cannot list resource "pods" in API group "" in the namespace "shop"', title: 'Forbidden', what: 'You are logged in, but your account may not do this.', use: 'Missing RBAC permission, or the wrong namespace.', parts: [['User "alice"', 'Who is asking.'], ['cannot list resource "pods"', 'What was refused.'], ['namespace "shop"', 'Where.']], tips: ['kubectl auth can-i list pods -n shop confirms it.', 'Ask the cluster admin for a Role and RoleBinding.'] },
      { id: 'notfound', cmd: 'Error from server (NotFound): deployments.apps "myap" not found', title: 'NotFound', what: 'No such object, in this namespace.', use: 'A typo, or the wrong namespace.', parts: [['"myap"', 'The name you typed.']], tips: ['Add -n NAMESPACE, or use -A to search all namespaces.'] },
      { id: 'noresource', cmd: 'error: the server doesn\'t have a resource type "ingresss"', title: 'No such resource type', what: 'The kind is spelled wrongly, or a custom kind is not installed.', use: 'A typo, or a missing add-on such as an Argo CD or cert-manager CRD.', parts: [['resource type', 'The kind you asked for.']], tips: ['kubectl api-resources lists every kind the cluster knows.'] },
      { id: 'noparse', cmd: 'error: error parsing deployment.yaml: error converting YAML to JSON: yaml: line 14: did not find expected key', title: 'YAML error', what: 'The file is not valid YAML. Usually wrong indentation.', use: 'A tab, or a line indented one space too far or too little.', parts: [['line 14', 'Look here, and at the line above.']], tips: ['YAML allows spaces only, never tabs.', 'Paste the file into Stanza’s Check my file page.'] },
      { id: 'unknown', cmd: 'Error from server (BadRequest): error when creating "deployment.yaml": Deployment in version "v1" cannot be handled as a Deployment: strict decoding error: unknown field "spec.template.spec.containers[0].port"', title: 'Unknown field', what: 'A field name does not exist where you put it.', use: 'A typo (port instead of ports), or a field at the wrong level.', parts: [['unknown field', 'The path of the field Kubernetes did not recognise.']], tips: ['kubectl explain deployment.spec.template.spec.containers shows the real fields.'] },
      { id: 'noversion', cmd: 'error: resource mapping not found for name: "myapp" namespace: "" from "deployment.yaml": no matches for kind "Deployment" in version "extensions/v1beta1"', title: 'No match for kind in version', what: 'The apiVersion was removed from Kubernetes, or a custom kind is not installed.', use: 'An old tutorial using extensions/v1beta1, apps/v1beta1 or autoscaling/v2beta2.', parts: [['extensions/v1beta1', 'A version that no longer exists.']], tips: ['Use apps/v1 for Deployments, networking.k8s.io/v1 for Ingress, autoscaling/v2 for HPA, batch/v1 for CronJob.'] },
      { id: 'selectorerr', cmd: 'The Deployment "myapp" is invalid: spec.template.metadata.labels: Invalid value: map[string]string{"app":"web"}: `selector` does not match template `labels`', title: 'Selector does not match template labels', what: 'The Deployment’s selector and the pod labels disagree.', use: 'A label changed in one place and not the other.', parts: [['selector', 'The labels the Deployment looks for.'], ['template labels', 'The labels the pods get.']], tips: ['Make template.metadata.labels include every label in selector.matchLabels.'] },
      { id: 'immutable', cmd: 'The Deployment "myapp" is invalid: spec.selector: Invalid value: ... field is immutable', title: 'Field is immutable', what: 'You tried to change a field that cannot change after creation, such as a Deployment’s selector.', use: 'Renaming a label on an existing Deployment.', parts: [['immutable', 'Cannot be changed once created.']], tips: ['Delete the object and apply it again. Expect a short outage.'] },
    ],
  },
  {
    id: 'sched',
    tool: 'Scheduling and start-up',
    kind: 'log',
    title: 'The pod will not start',
    blurb: 'Read the Events at the bottom of kubectl describe pod.',
    commands: [
      { id: 'fail', cmd: '0/3 nodes are available: 3 Insufficient cpu. preemption: 0/3 nodes are available: 3 No preemption victims found for incoming pod.', title: 'Insufficient cpu / memory', what: 'No node has enough unreserved CPU or memory for the pod’s requests.', use: 'Requests that are too big, too many pods, or a small cluster.', parts: [['0/3 nodes', 'None of the three nodes will do.'], ['Insufficient cpu', 'The reason.']], tips: ['Lower the requests, scale down something else, or add a node.', 'kubectl describe node shows Allocated resources.'] },
      { id: 'taint', cmd: '0/3 nodes are available: 3 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }', title: 'Untolerated taint', what: 'Every node is marked to keep ordinary pods away.', use: 'A single-node cluster where the only node is a control-plane node.', parts: [['taint', 'A mark that repels pods.']], tips: ['On a test cluster: kubectl taint nodes --all node-role.kubernetes.io/control-plane-', 'Otherwise add a worker node.'] },
      { id: 'pullnotfound', cmd: 'Failed to pull image "myuser/myapp:1.1": rpc error: code = NotFound desc = failed to pull and unpack image: not found', title: 'Image not found', what: 'The registry has no such image or tag.', use: 'A typo in the tag, or the image was never pushed.', parts: [['not found', 'No image with that name and tag.']], tips: ['Check the tag on the registry. docker pull the same name on your machine to test.'] },
      { id: 'unauth', cmd: 'Failed to pull image "registry.example.com/app:1.0": failed to authorize: authentication required', title: 'Image pull unauthorized', what: 'The registry is private, and the pod has no login.', use: 'A private image with no imagePullSecrets.', parts: [['authentication required', 'The registry asked for a login.']], tips: ['Create a registry Secret with kubectl create secret docker-registry, entering the password at a prompt, and name it under imagePullSecrets.'] },
      { id: 'cm', cmd: 'Error: configmap "myapp-config" not found', title: 'ConfigMap or Secret not found', what: 'The pod needs a ConfigMap or Secret that does not exist in its namespace.', use: 'The ConfigMap was not applied yet, or is in another namespace.', parts: [['configmap "myapp-config"', 'The missing object.']], tips: ['Apply it first. It must be in the same namespace as the pod.'] },
      { id: 'nonroot', cmd: 'Error: container has runAsNonRoot and image has non-numeric user (node), cannot verify user is non-root', title: 'Non-numeric user with runAsNonRoot', what: 'The image says USER node (a name), and Kubernetes cannot prove that is not root.', use: 'runAsNonRoot: true without a numeric user.', parts: [['non-numeric user', 'A user name, not a number.']], tips: ['Add runAsUser with the number: 1000 for the node user, 101 for nginx, 10001 for Stanza’s Dockerfiles.'] },
      { id: 'psa', cmd: 'Error from server (Forbidden): pods "myapp" is forbidden: violates PodSecurity "restricted:latest": allowPrivilegeEscalation != false', title: 'Violates PodSecurity', what: 'The namespace refuses pods that break its security level.', use: 'A namespace labelled baseline or restricted, and a pod without the safe settings.', parts: [['restricted:latest', 'The level the namespace enforces.'], ['allowPrivilegeEscalation != false', 'The setting that is missing.']], tips: ['Stanza’s Deployment generator adds the settings for "restricted".'] },
    ],
  },
  {
    id: 'running',
    tool: 'Running',
    kind: 'log',
    title: 'It runs, but you cannot reach it',
    blurb: 'Check each step of the path: pod, Service, Ingress.',
    commands: [
      { id: 'probefail', cmd: 'Readiness probe failed: Get "http://10.244.1.7:8080/healthz": dial tcp 10.244.1.7:8080: connect: connection refused', title: 'Readiness probe failed', what: 'The check could not connect, so the pod is never marked ready and gets no traffic.', use: 'A wrong port or path, an app that listens only on 127.0.0.1, or a slow start.', parts: [['connection refused', 'Nothing listens on that port yet.']], tips: ['The app must listen on 0.0.0.0, not localhost.', 'Add initialDelaySeconds, or a startupProbe for a slow app.', 'A 404 means the path does not exist: use one that does.'] },
      { id: 'liveness', cmd: 'Liveness probe failed: HTTP probe failed with statuscode: 500\nContainer myapp failed liveness probe, will be restarted', title: 'Liveness probe failed', what: 'The app answered with an error, so Kubernetes is restarting it.', use: 'A check that is too strict, or an app that really is stuck.', parts: [['will be restarted', 'The container is killed and started again.']], tips: ['Do not make the liveness probe depend on a database.', 'Raise failureThreshold and timeoutSeconds if the app is only slow.'] },
      { id: 'refusedsvc', cmd: 'curl: (7) Failed to connect to myapp port 80: Connection refused', title: 'Service refuses the connection', what: 'The Service exists, but nothing is behind it.', use: 'A selector that matches no ready pod, or the wrong targetPort.', parts: [['Connection refused', 'No pod accepted the connection.']], tips: ['kubectl get endpoints myapp: is it <none>?', 'Check targetPort matches the port the app listens on.'] },
      { id: 'ing404', cmd: '404 Not Found  (nginx)', title: 'Ingress returns 404', what: 'The ingress controller received the request, but no rule matches.', use: 'A wrong host name or path, or a missing Host header in a test.', parts: [['404 (nginx)', 'The controller’s own "no rule" page, not your app.']], tips: ['Test with: curl -H "Host: app.example.com" http://ADDRESS/', 'kubectl describe ingress shows the rules it loaded.', 'Check ingressClassName matches an installed controller.'] },
      { id: 'ing503', cmd: '503 Service Temporarily Unavailable  (nginx)', title: 'Ingress returns 503', what: 'The rule matches, but the Service has no ready pods.', use: 'Pods are not ready, or the Service name or port in the rule is wrong.', parts: [['503', 'The controller found no backend to use.']], tips: ['kubectl get endpoints NAME for the Service named in the Ingress.', 'The Service must be in the same namespace as the Ingress.'] },
      { id: 'dnsfail', cmd: 'curl: (6) Could not resolve host: myapp.shop.svc.cluster.local', title: 'Name does not resolve', what: 'The name of the Service cannot be found.', use: 'A typo, the wrong namespace in the name, or the cluster DNS is down.', parts: [['myapp.shop', 'Service name, then namespace.']], tips: ['Test from inside a pod: kubectl exec POD -- nslookup myapp.shop.', 'kubectl get pods -n kube-system: are the DNS (coredns) pods running?'] },
    ],
  },
];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = {
  KS_CONCEPT_GROUPS, KS_CONCEPT_WORDS, KS_COMMAND_GROUPS, KS_COMMAND_WORDS,
  KS_FIELD_GROUPS, KS_FIELD_WORDS, KS_STATUS_GROUPS, KS_STATUS_WORDS,
  KS_ERROR_GROUPS, KS_ERROR_WORDS,
};
