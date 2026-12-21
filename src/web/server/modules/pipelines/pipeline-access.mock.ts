// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

// In-memory stand-in for the pipeline access API until core ships it.
// Only membership is mocked: owner and user details come from core.

import type {
	IInvitePipelineMembersRequest,
	IPipelineAccessUser,
	IPipelineMember,
	IRemovePipelineMembersRequest,
	IUpdatePipelineMembersRequest
} from '@@/shared/types/pipeline-access.type'

const memberStore = new Map<string, Map<string, IPipelineMember>>()

/** On by default until core ships the endpoints. Never in production, where it would fake access. */
export function isPipelineAccessMockEnabled(): boolean {
	return process.env.PIPELINE_ACCESS_MOCK !== 'false' && process.env.NODE_ENV !== 'production'
}

function membersOf(key: string): Map<string, IPipelineMember> {
	let members = memberStore.get(key)
	if (!members) {
		members = new Map()
		memberStore.set(key, members)
	}
	return members
}

export function getMockMembers(key: string): IPipelineMember[] {
	return [...membersOf(key).values()].sort((a, b) => a.username.localeCompare(b.username))
}

export async function inviteMockMembers(
	key: string,
	body: IInvitePipelineMembersRequest,
	getUser: (userId: string) => Promise<IPipelineAccessUser | null>
): Promise<IPipelineMember[]> {
	const members = membersOf(key)
	const now = new Date().toISOString()
	for (const { user_id, role } of body?.members ?? []) {
		const user = await getUser(user_id)
		if (user) members.set(user_id, { ...user, role, last_updated: now })
	}
	return getMockMembers(key)
}

export function updateMockMembers(
	key: string,
	body: IUpdatePipelineMembersRequest
): IPipelineMember[] {
	const members = membersOf(key)
	const now = new Date().toISOString()
	for (const { user_id, role } of body?.members ?? []) {
		const member = members.get(user_id)
		if (member) members.set(user_id, { ...member, role, last_updated: now })
	}
	return getMockMembers(key)
}

export function removeMockMembers(
	key: string,
	body: IRemovePipelineMembersRequest
): IPipelineMember[] {
	const members = membersOf(key)
	for (const userId of body?.user_ids ?? []) members.delete(userId)
	return getMockMembers(key)
}
