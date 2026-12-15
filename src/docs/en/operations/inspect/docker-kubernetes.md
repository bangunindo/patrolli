# Docker and Kubernetes

The image includes the client at `/patrolli`. Use the same container and Unix user as the daemon. No exposed port, socket bind mount, additional process at startup or database credentials are needed for the client.

## Docker Compose

Enable `global.inspect: {}` in the [node configuration](./configuration). With a writable container filesystem, the daemon can create `/run/patrolli` if its user can write to `/run`. For a read-only root filesystem, mount a private writable runtime directory. This example uses UID and GID 1000; substitute the actual service IDs.

```yaml
services:
  patrolli:
    tmpfs:
      - /run/patrolli:uid=1000,gid=1000,mode=0700
```

```sh
docker compose up -d --force-recreate patrolli
docker compose exec -T patrolli /patrolli inspect doctor
docker exec patrolli /patrolli inspect lookup list --json
```

## Kubernetes

Use one socket per pod. Mount an `emptyDir` at `/run/patrolli-runtime` and let the daemon create a private subdirectory inside it. Give the process permission to create that subdirectory, for example via the pod's `fsGroup`. Configure `global.inspect.socket: /run/patrolli-runtime/private/inspect.sock`.

```yaml
spec:
  securityContext:
    fsGroup: 1000
  containers:
    - name: patrolli
      image: patrolli-core:YOUR_VERSION
      env:
        - name: PATROLLI_INSPECT_SOCKET
          value: /run/patrolli-runtime/private/inspect.sock
      volumeMounts:
        - name: runtime
          mountPath: /run/patrolli-runtime
  volumes:
    - name: runtime
      emptyDir:
        medium: Memory
```

```sh
kubectl exec -n monitoring patrolli-0 -c patrolli -- /patrolli inspect bgp summary
```

Use `-i` for stdin. Avoid allocating a TTY for [machine-readable output](./scripting). `PATROLLI_INSPECT_SOCKET` controls the client; YAML controls the daemon.

If the socket is missing, verify that you restarted the right container with inspection enabled. For permission errors, check the effective UID/GID, directory traversal permissions and [socket ownership](./security).
