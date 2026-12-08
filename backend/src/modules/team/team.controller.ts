
import { FastifyReply, FastifyRequest } from 'fastify';
import { TeamService } from './team.service.js';
import {
  AcceptInvitationBody,
  InviteMemberBody,
  UpdateRoleBody,
  ValidateInvitationQuery,
} from './team.types.js';

export class TeamController {
  public static async listMembers(request: FastifyRequest, reply: FastifyReply) {
    const members = await TeamService.listMembers(request.user!.organizationId);

    return reply.status(200).send({
      data: members,
      meta: {
        total: members.length,
      },
    });
  }

  public static async inviteMember(
    request: FastifyRequest<{ Body: InviteMemberBody }>,
    reply: FastifyReply
  ) {
    const invitation = await TeamService.inviteMember(
      request.user!.organizationId,
      request.body,
      request.user!.id
    );

    return reply.status(201).send({
      success: true,
      message: 'Invitation sent successfully',
      data: invitation,
    });
  }

  public static async resendInvitation(
    request: FastifyRequest<{ Params: { invitationId: string } }>,
    reply: FastifyReply
  ) {
    const invitation = await TeamService.resendInvitation(
      request.user!.organizationId,
      request.params.invitationId,
      request.user!.id
    );

    return reply.status(200).send({
      success: true,
      message: 'Invitation resent successfully',
      data: invitation,
    });
  }

  public static async validateInvitation(
    request: FastifyRequest<{ Querystring: ValidateInvitationQuery }>,
    reply: FastifyReply
  ) {
    const result = await TeamService.validateInvitation(request.query.token || '');

    return reply.status(200).send({
      data: result,
    });
  }

  public static async acceptInvitation(
    request: FastifyRequest<{ Body: AcceptInvitationBody }>,
    reply: FastifyReply
  ) {
    const member = await TeamService.acceptInvitation(request.body);

    return reply.status(200).send({
      success: true,
      message: 'Invitation accepted and account activated successfully',
      data: member,
    });
  }

  public static async updateMemberRole(
    request: FastifyRequest<{ Params: { userId: string }; Body: UpdateRoleBody }>,
    reply: FastifyReply
  ) {
    const { userId } = request.params;

    const member = await TeamService.updateMemberRole(
      userId,
      request.body.role,
      request.user!.organizationId
    );

    return reply.status(200).send({
      data: member,
    });
  }

  public static async removeMember(
    request: FastifyRequest<{ Params: { userId: string } }>,
    reply: FastifyReply
  ) {
    const { userId } = request.params;

    await TeamService.removeMember(
      userId,
      request.user!.id,
      request.user!.organizationId
    );

    return reply.status(200).send({
      success: true,
      message: 'Member removed successfully',
    });
  }
}
