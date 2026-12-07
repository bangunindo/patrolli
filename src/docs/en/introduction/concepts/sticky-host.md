---
description: A sticky host stays assigned to its selected node during cluster rebalancing.
---

# Sticky host

A sticky host stays assigned to a specific node in a cluster with a backend. This is useful when a host can only be reached from a particular node or site, or when it needs to stay on a node for locality or licensing reasons.

## How it works

![A sticky host stays assigned to node A. A standby can take over node A, while the host does not automatically move to node B.](./assets/sticky-host/sticky-host-light.svg){.light-only}
![A sticky host stays assigned to node A. A standby can take over node A, while the host does not automatically move to node B.](./assets/sticky-host/sticky-host-dark.svg){.dark-only}

Normally, the cluster balancer assigns hosts to nodes and can move them as the cluster changes. A sticky host stays on its selected node during rebalancing. The selected node must be active when the assignment is made.

In an active-standby deployment, a standby can take over the same node identity when the active node fails. The sticky host stays assigned to that node, and monitoring continues when the standby becomes active.

If no standby takes over that identity, the sticky host remains assigned to the unavailable node and waits for it to return. It does not automatically move to another node. Use automatic assignment instead when a host should move to another node after its owner fails.

Removing a sticky assignment allows the cluster balancer to assign the host automatically in a later cycle.

## Assign a host to a node

To make a host sticky, choose the host and the active node that should monitor it. The host then stays assigned to that node, even when the cluster rebalances its other hosts.

Sticky host assignment requires a backend. The web interface does not yet provide controls to set or remove an assignment. Ask your Patrolli administrator to make the change for you.

## Return a host to automatic assignment

Ask your Patrolli administrator to remove the sticky assignment when the host no longer needs to stay on a particular node. Patrolli can then assign it to a node automatically.

See [clustering](../../getting-started/deployment/clustering) for more about node assignment and failover.
