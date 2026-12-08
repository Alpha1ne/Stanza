'use strict';

/*
  kustomize-ref.js — four Kustomize reference pages: concepts, commands,
  kustomization.yaml fields and errors. Same shape as helm-ref.js.
*/

/* ===================================================================== *
 *  Concepts
 * ===================================================================== */

const KM_CONCEPT_WORDS = [
  ['Base', 'Your app written once, as plain Kubernetes YAML.'],
  ['Overlay', 'One environment on top of the base: only what is different.'],
  ['Patch', 'A small piece of YAML merged into an existing object.'],
  ['Generator', 'Makes an object (a ConfigMap or Secret) from plain text.'],
  ['Transformer', 'Changes every object the same way, such as adding a namespace.'],
];

const KM_CONCEPT_GROUPS = [
  {
    id: 'idea',
    tool: 'The idea',
    kind: 'text',
    title: 'The idea: change YAML without copying it',
    blurb: 'To run dev and prod, people copy the YAML and edit it. Then the copies drift apart. Kustomize keeps one copy and describes the differences.',
    commands: [
      {
        id: 'layers',
        cmd: `base/                 your app, written once
overlays/
  dev/                changes for dev
  prod/               changes for prod`,
        title: 'Base and overlays',
        what: 'The base is complete and plain. Each overlay says "start from the base, then change these things".',
        use: 'Fix a bug in the base and every environment gets it.',
        parts: [['base/', 'Plain YAML that works on its own.'], ['overlays/dev', 'A kustomization.yaml that points at the base.'], ['overlays/prod', 'Another one, with other changes.']],
        tips: ['The base is never edited by an overlay. Overlays only add on top.'],
      },
      {
        id: 'notemplates',
        cmd: `# Helm:      image: {{ .Values.image.tag }}
# Kustomize: image: myuser/myapp:1.0   (plain YAML)`,
        title: 'No templates',
        what: 'Every file in a Kustomize base is valid Kubernetes YAML you could kubectl apply directly.',
        use: 'Easy to read, and the YAML tools you already use (linters, editors) work on it.',
        parts: [['plain YAML', 'No {{ }} blanks.']],
        tips: ['Helm and Kustomize solve the same problem differently. Helm uses blanks and values. Kustomize uses overlays and patches.', 'kubectl has Kustomize built in: kubectl apply -k.'],
      },
      {
        id: 'build',
        cmd: `kubectl kustomize overlays/prod   # prints the result
kubectl apply -k overlays/prod    # applies it`,
        title: 'Build, then apply',
        what: 'Kustomize reads the folder, applies all the changes, and prints plain YAML. kubectl apply -k does that and then applies it.',
        use: 'Always read the build output before applying.',
        parts: [['kubectl kustomize', 'Build only.'], ['-k', 'The folder holds a Kustomize setup.']],
      },
    ],
  },
  {
    id: 'changes',
    tool: 'Kinds of change',
    kind: 'yaml',
    title: 'The ways an overlay can change things',
    blurb: 'From simple fields to patches.',
    commands: [
      {
        id: 'simple',
        cmd: `namespace: prod
namePrefix: prod-
images:
  - name: myuser/myapp
    newTag: "1.1"
replicas:
  - name: myapp
    count: 5`,
        title: 'Built-in changes',
        what: 'Fields that change one common thing everywhere.',
        use: 'Namespace, names, image tags and replica counts: most overlays need nothing else.',
        parts: [['namespace', 'Put every object in this namespace.'], ['namePrefix', 'Add to the start of every name.'], ['images', 'Change image names or tags, by image name.'], ['replicas', 'Change a Deployment’s count, by name.']],
      },
      {
        id: 'patchmerge',
        cmd: `patches:
  - path: resources-patch.yaml`,
        title: 'Patches',
        what: 'A small YAML file, shaped like the object, with only the fields to change.',
        use: 'Anything the built-in fields do not cover: resources, probes, extra settings.',
        parts: [['patches', 'A list of changes.'], ['path', 'A file that names the object (kind and name) and the new fields.']],
        tips: ['Lists of containers are matched by name, so only the container you name changes.'],
      },
      {
        id: 'generators',
        cmd: `configMapGenerator:
  - name: myapp-config
    literals:
      - LOG_LEVEL=info`,
        title: 'Generators',
        what: 'Makes a ConfigMap from key=value lines. Kustomize adds a short hash to its name.',
        use: 'When a setting changes, the name changes, so pods restart on their own and pick it up.',
        parts: [['configMapGenerator', 'Make a ConfigMap.'], ['literals', 'The key=value pairs.']],
        careful: 'Never put a password in literals or in a secretGenerator you commit. Create Secrets another way.',
      },
    ],
  },
];

/* ===================================================================== *
 *  Commands
 * ===================================================================== */

const KM_COMMAND_WORDS = [
  ['kubectl kustomize', 'Builds a folder and prints the YAML.'],
  ['-k', 'Short for --kustomize: "this is a Kustomize folder".'],
  ['kustomize', 'A separate command-line tool, a newer version of what kubectl contains.'],
];

const KM_COMMAND_GROUPS = [
  {
    id: 'build',
    tool: 'Build and apply',
    title: 'See it, then apply it',
    blurb: 'The three commands you will use most.',
    commands: [
      { id: 'kustomize', cmd: 'kubectl kustomize overlays/prod', title: 'Build and print', what: 'Applies all the changes and prints the final YAML. Nothing is sent to the cluster.', use: 'Before every apply, to read what you will get.', parts: [['kustomize', 'Build.'], ['overlays/prod', 'The folder with a kustomization.yaml.']], tips: ['Add | less to scroll, or > out.yaml to save.', 'The standalone form is: kustomize build overlays/prod.'] },
      { id: 'diff', cmd: 'kubectl diff -k overlays/prod', title: 'Show the difference', what: 'Compares the build with what is in the cluster.', use: 'To see what an apply would change.', parts: [['diff', 'Compare.'], ['-k', 'Build the folder first.']], tips: ['Exit code 1 means there are differences. That is not an error.'] },
      { id: 'apply', cmd: 'kubectl apply -k overlays/prod', title: 'Apply', what: 'Builds the folder and applies the result.', use: 'To deploy an environment.', parts: [['apply', 'Create or update.'], ['-k', 'The folder is a Kustomize folder.']] },
      { id: 'delete', cmd: 'kubectl delete -k overlays/prod', title: 'Delete', what: 'Deletes everything the folder builds.', use: 'To clean up an environment.', parts: [['delete -k', 'Remove what this folder builds.']], careful: 'Check the namespace in the output of kubectl kustomize first.' },
    ],
  },
  {
    id: 'edit',
    tool: 'Edit from the command line',
    title: 'Change kustomization.yaml without an editor',
    blurb: 'These need the standalone kustomize tool, run in the folder.',
    commands: [
      { id: 'setimage', cmd: 'kustomize edit set image myuser/myapp=myuser/myapp:1.1', title: 'Set an image tag', what: 'Writes the new tag into the images: list of kustomization.yaml.', use: 'In a CI job that releases a new version.', parts: [['edit set image', 'Change the images: list.'], ['old=new', 'Image name, then the new name and tag.']], tips: ['Then commit the file. Git holds the truth.'] },
      { id: 'setns', cmd: 'kustomize edit set namespace prod', title: 'Set the namespace', what: 'Writes namespace: prod into kustomization.yaml.', use: 'To make a new overlay quickly.', parts: [['edit set namespace', 'Change the namespace field.']] },
      { id: 'add', cmd: 'kustomize edit add resource service.yaml', title: 'Add a file', what: 'Adds a file to the resources: list.', use: 'After you create a new YAML file.', parts: [['edit add resource', 'Add to resources.']] },
      { id: 'fix', cmd: 'kustomize edit fix', title: 'Update old fields', what: 'Rewrites deprecated fields (commonLabels, bases, patchesStrategicMerge) to the current ones.', use: 'When an old tutorial’s file shows warnings.', parts: [['edit fix', 'Modernise.']] },
    ],
  },
  {
    id: 'inspect',
    tool: 'Look at the cluster',
    title: 'Check what is running',
    blurb: 'Normal kubectl, on what Kustomize made.',
    commands: [
      { id: 'getall', cmd: 'kubectl get all -n prod', title: 'List what is there', what: 'Shows pods, services and deployments of the namespace.', use: 'After an apply.', parts: [['-n prod', 'The namespace of the overlay.']] },
      { id: 'cm', cmd: 'kubectl get configmap -n prod', title: 'See the hashed ConfigMap', what: 'Lists ConfigMaps. A generated one has a hash after its name, like myapp-config-8k2m5h6d.', use: 'To confirm a setting change made a new ConfigMap.', parts: [['configmap', 'The kind.']], tips: ['Old ConfigMaps stay until you apply with --prune, or delete them.'] },
      { id: 'rollout', cmd: 'kubectl rollout status deployment/myapp -n prod', title: 'Wait for the update', what: 'Waits until the new pods are ready.', use: 'In scripts after apply -k.', parts: [['rollout status', 'Watch the update.']] },
    ],
  },
];

/* ===================================================================== *
 *  kustomization.yaml fields
 * ===================================================================== */

const KM_FIELD_WORDS = [
  ['apiVersion / kind', 'The first two lines of a kustomization.yaml. Always the same.'],
  ['resources', 'The files and folders to build.'],
  ['strategic merge', 'The usual patch kind: write the object with only the fields to change.'],
];

const KM_FIELD_GROUPS = [
  {
    id: 'basics',
    tool: 'Basics',
    kind: 'yaml',
    title: 'The fields most files use',
    blurb: 'A kustomization.yaml lists what to build, then what to change.',
    commands: [
      { id: 'header', cmd: `apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization`, title: 'apiVersion and kind', what: 'Identify the file. Both lines are optional, but write them.', use: 'The top of every kustomization.yaml.', parts: [['kustomize.config.k8s.io/v1beta1', 'Kustomize’s own API.'], ['Kustomization', 'The file type.']], tips: ['This file is read by Kustomize and is never sent to the cluster.'] },
      { id: 'resources', cmd: `resources:
  - deployment.yaml
  - service.yaml
  - ../../base`, title: 'resources', what: 'Files to include, or folders that hold their own kustomization.yaml.', use: 'In a base: the YAML files. In an overlay: the base folder.', parts: [['deployment.yaml', 'A file, relative to this one.'], ['../../base', 'A folder with a kustomization.yaml in it.']], careful: 'Paths must stay inside the folder tree. Kustomize refuses files outside it, for safety.' },
      { id: 'namespace', cmd: 'namespace: prod', title: 'namespace', what: 'Sets the namespace on every object.', use: 'One overlay per environment.', parts: [['namespace', 'Applies to every namespaced object.']], tips: ['It does not create the namespace. Create it first, or list a Namespace in resources.'] },
      { id: 'prefix', cmd: `namePrefix: prod-
nameSuffix: -v2`, title: 'namePrefix and nameSuffix', what: 'Adds text to the start or end of every object name.', use: 'Two environments in one namespace.', parts: [['namePrefix', 'Start.'], ['nameSuffix', 'End.']], tips: ['References inside the files (a Service’s selector is not one, but envFrom names are) are updated for you.'] },
    ],
  },
  {
    id: 'change',
    tool: 'Changing things',
    kind: 'yaml',
    title: 'Fields that change objects',
    blurb: 'Labels, images, replicas and patches.',
    commands: [
      { id: 'labels', cmd: `labels:
  - pairs:
      app.kubernetes.io/name: myapp
    includeSelectors: true`, title: 'labels', what: 'Adds labels to every object. includeSelectors also puts them in selectors.', use: 'A common label across the whole app.', parts: [['pairs', 'key: value labels.'], ['includeSelectors', 'true: also in Deployment and Service selectors.']], careful: 'Selectors cannot change after creation. Do not add or change an includeSelectors label on a running app. The older commonLabels field is deprecated.' },
      { id: 'images', cmd: `images:
  - name: myuser/myapp
    newTag: "1.1"`, title: 'images', what: 'Changes the name or tag of an image everywhere it appears.', use: 'Releases: each overlay sets its own tag.', parts: [['name', 'The image name in the base, without the tag.'], ['newTag', 'The tag to use. Quote it.'], ['newName', 'A different image name or registry.'], ['digest', 'A fixed digest instead of a tag.']] },
      { id: 'replicas', cmd: `replicas:
  - name: myapp
    count: 5`, title: 'replicas', what: 'Sets the replica count of a Deployment or StatefulSet, by its name in the base.', use: 'More copies in prod.', parts: [['name', 'The object’s name before any prefix.'], ['count', 'The number.']] },
      { id: 'patches', cmd: `patches:
  - path: resources-patch.yaml
  - target:
      kind: Deployment
      name: myapp
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 4`, title: 'patches', what: 'Merges changes into objects. A file or inline text. Strategic merge (a YAML shape) or JSON patch (a list of operations).', use: 'Resources, probes, anything else.', parts: [['path', 'A patch file in the shape of the object.'], ['target', 'Which object, when it is not named inside the patch.'], ['patch', 'Inline patch text.'], ['op / path / value', 'JSON patch: replace, add or remove one spot.']], tips: ['Strategic merge is easier to read. Use JSON patch to remove a field or change one list item by position.'] },
    ],
  },
  {
    id: 'generate',
    tool: 'Generators',
    kind: 'yaml',
    title: 'Making ConfigMaps and Secrets',
    blurb: 'Objects built from plain text.',
    commands: [
      { id: 'cmgen', cmd: `configMapGenerator:
  - name: myapp-config
    literals:
      - APP_ENV=production
    files:
      - app.properties`, title: 'configMapGenerator', what: 'Builds a ConfigMap from key=value lines and from files.', use: 'Settings that change with the environment.', parts: [['name', 'The ConfigMap name. A hash is added.'], ['literals', 'key=value lines.'], ['files', 'Each file becomes one key.']], tips: ['Pods that use it restart when it changes, because the hashed name changes.'] },
      { id: 'behavior', cmd: `configMapGenerator:
  - name: myapp-config
    behavior: merge
    literals:
      - LOG_LEVEL=warn`, title: 'behavior', what: 'In an overlay, says what to do with a ConfigMap of the same name from the base.', use: 'Change or add a few settings in one environment.', parts: [['create', 'Make a new one (the default).'], ['merge', 'Keep the base keys, change or add these.'], ['replace', 'Throw the base keys away.']], careful: 'merge or replace need the base to have a generator with the same name.' },
      { id: 'secgen', cmd: `secretGenerator:
  - name: myapp-secret
    files:
      - DB_PASSWORD=password.txt
    type: Opaque`, title: 'secretGenerator', what: 'Builds a Secret from files or literals.', use: 'Only with files that are NOT committed to Git.', parts: [['files', 'key=filename pairs. The file holds the secret.'], ['type', 'Opaque is the normal kind.']], careful: 'A password in literals, or in a committed file, is in Git forever. Stanza refuses it. Make Secrets with the Config & Secret script, or use a secrets tool.' },
      { id: 'genopts', cmd: `generatorOptions:
  disableNameSuffixHash: true`, title: 'generatorOptions', what: 'Settings for all generators in the file.', use: 'disableNameSuffixHash: true turns the hash off.', parts: [['disableNameSuffixHash', 'true: keep the plain name.']], careful: 'Without the hash, pods do not restart when a ConfigMap changes. Run kubectl rollout restart yourself.' },
    ],
  },
];

/* ===================================================================== *
 *  Errors
 * ===================================================================== */

const KM_ERROR_WORDS = [
  ['accumulating', 'Kustomize collects resources before changing them. Errors here mean a file could not be loaded.'],
  ['Id', 'Kind, name and namespace together. How Kustomize recognises an object.'],
  ['load restrictor', 'The safety rule that stops a kustomization reading files outside its folder tree.'],
];

const KM_ERROR_GROUPS = [
  {
    id: 'load',
    tool: 'Loading files',
    kind: 'log',
    title: 'Kustomize cannot find or read something',
    blurb: 'Messages from kubectl kustomize and kubectl apply -k.',
    commands: [
      { id: 'nofile', cmd: 'error: must build at directory: not a valid directory: evalsymlink failure on \'/home/user/k8s/overlays/prod\' : lstat /home/user/k8s/overlays/prod: no such file or directory', title: 'Not a valid directory', what: 'The folder you named does not exist.', use: 'A typo, or running the command from the wrong place.', parts: [['evalsymlink failure', 'Kustomize could not open the path.']], tips: ['Check with ls. Paths are relative to where you run the command.'] },
      { id: 'nokz', cmd: 'Error: unable to find one of \'kustomization.yaml\', \'kustomization.yml\' or \'Kustomization\' in directory \'/home/user/k8s/base\'', title: 'No kustomization.yaml', what: 'The folder has no kustomization file.', use: 'A resources entry that points at a folder without one, or a wrong file name.', parts: [['kustomization.yaml', 'The name must be exactly this (lowercase).']], tips: ['Name it kustomization.yaml, not Kustomization.yaml or kustomize.yaml.'] },
      { id: 'accum', cmd: 'Error: accumulating resources: accumulation err=\'accumulating resources from \'service.yml\': evalsymlink failure on \'/home/user/k8s/base/service.yml\' : lstat ...: no such file or directory\'', title: 'accumulating resources', what: 'A file in resources: does not exist.', use: 'A misspelled name, or .yml versus .yaml.', parts: [['accumulating resources from \'service.yml\'', 'The entry it could not load.']], tips: ['Compare the name in resources: with the real file name, letter by letter.'] },
      { id: 'restrict', cmd: 'Error: security; file \'/home/user/k8s/shared/config.yaml\' is not in or below \'/home/user/k8s/base\'', title: 'File is outside the folder', what: 'The load restrictor blocks files above the kustomization’s own folder.', use: 'A resource such as ../shared/config.yaml.', parts: [['not in or below', 'The path leaves the folder tree.']], tips: ['Put the file inside, or make it its own folder with a kustomization.yaml and list the folder.', '--load-restrictor LoadRestrictionsNone turns the rule off. Avoid it.'] },
    ],
  },
  {
    id: 'content',
    tool: 'Content',
    kind: 'log',
    title: 'A file is wrong',
    blurb: 'Kustomize found the file, but could not use it.',
    commands: [
      { id: 'unknown', cmd: 'Error: invalid Kustomization: json: unknown field "resource"', title: 'Unknown field', what: 'A field name in kustomization.yaml does not exist.', use: 'A typo: resource instead of resources.', parts: [['unknown field "resource"', 'The name it did not recognise.']], tips: ['Fields are case-sensitive: configMapGenerator, namePrefix.'] },
      { id: 'dup', cmd: 'Error: accumulating resources: may not add resource with an already registered id: Deployment.v1.apps/myapp.default', title: 'Already registered id', what: 'Two files make the same object: same kind, name and namespace.', use: 'A file listed twice, or an overlay that lists a base file AND the base folder.', parts: [['Deployment.v1.apps/myapp.default', 'Kind, version, group, name and namespace.']], tips: ['List each file once. An overlay should list only the base folder.'] },
      { id: 'nomatch', cmd: 'Error: no matches for Id Deployment.v1.apps/myapp.[noNs]; failed to find unique target for patch Deployment.v1.apps/myapp.[noNs]', title: 'Patch target not found', what: 'A patch names an object that is not in the build.', use: 'A wrong name in the patch, or a name that has a prefix by then.', parts: [['Deployment.v1.apps/myapp', 'What the patch asked for.']], tips: ['Use the name written in the BASE, before namePrefix.', 'Check the kind and the apiVersion too.'] },
      { id: 'nometa', cmd: 'Error: trouble configuring builtin PatchTransformer with config: missing metadata.name in object', title: 'Patch has no name', what: 'A patch file did not say which object it changes.', use: 'A patch with no metadata.name, and no target in kustomization.yaml.', parts: [['missing metadata.name', 'The patch cannot find its object.']], tips: ['Write apiVersion, kind and metadata.name in the patch, exactly as in the base.'] },
      { id: 'merge', cmd: 'Error: merging from generator &{0xc... }: id resmap.ResId{Gvk:resid.Gvk{Group:"", Version:"v1", Kind:"ConfigMap"}, Name:"myapp-config", Namespace:""} does not exist; cannot merge or replace', title: 'Cannot merge a generator', what: 'An overlay uses behavior: merge, but the base has no generator of that name.', use: 'A different ConfigMap name in the overlay and the base.', parts: [['does not exist; cannot merge or replace', 'No ConfigMap of that name to merge into.']], tips: ['Use the SAME name as the base generator.', 'Or use behavior: create for a new ConfigMap.'] },
      { id: 'yamlerr', cmd: 'Error: map[string]interface {}(nil): yaml: line 9: did not find expected key', title: 'YAML error', what: 'A file is not valid YAML. Usually wrong indentation.', use: 'A tab, or a line indented too far.', parts: [['line 9', 'Look here, and one line above.']], tips: ['Use spaces only. Paste the file into Stanza’s Check my file page.'] },
    ],
  },
  {
    id: 'cluster',
    tool: 'Applying',
    kind: 'log',
    title: 'Built fine, then the cluster refuses',
    blurb: 'The build works with kubectl kustomize, but apply -k fails.',
    commands: [
      { id: 'nons', cmd: 'Error from server (NotFound): error when creating "STDIN": namespaces "prod" not found', title: 'Namespace not found', what: 'The overlay sets a namespace that does not exist.', use: 'Kustomize does not create namespaces for you.', parts: [['namespaces "prod" not found', 'Create it first.']], tips: ['kubectl create namespace prod, or use Stanza’s Namespace generator and apply it first.'] },
      { id: 'selector', cmd: 'The Deployment "myapp" is invalid: spec.selector: Invalid value: ... field is immutable', title: 'Selector is immutable', what: 'A selector changed on an object that already exists.', use: 'Adding a labels: pair with includeSelectors: true to a running app.', parts: [['field is immutable', 'Selectors cannot change after creation.']], tips: ['Do not change selector labels. To fix it, delete the Deployment and apply again (a short outage).'] },
      { id: 'hash', cmd: 'Error from server (NotFound): configmaps "myapp-config" not found   # pod is CreateContainerConfigError', title: 'Pod cannot find the ConfigMap', what: 'The pod asks for the plain name, but the ConfigMap has a hash.', use: 'The Deployment is outside the build, so Kustomize could not rewrite its reference.', parts: [['myapp-config', 'The plain name in a file Kustomize did not process.']], tips: ['Apply with -k, never with -f, on files that use a generated name.', 'Or set generatorOptions: disableNameSuffixHash: true.'] },
    ],
  },
];

// Lets Node load this file for testing. Browsers ignore it.
if (typeof module !== 'undefined') module.exports = {
  KM_CONCEPT_GROUPS, KM_CONCEPT_WORDS, KM_COMMAND_GROUPS, KM_COMMAND_WORDS,
  KM_FIELD_GROUPS, KM_FIELD_WORDS, KM_ERROR_GROUPS, KM_ERROR_WORDS,
};
