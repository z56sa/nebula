/**
 * Central moderation access checks for the case/records center.
 *
 * Access is intentionally layered so a low-ranked moderator can browse records
 * but cannot modify them:
 *  - staff  : can view/browse/search records, add member notes, open the panel.
 *  - recordAdmin : can edit existing case records (audited, never deleted).
 *
 * Configured roles are honored in addition to Discord permissions:
 *  - guild_settings.mod_staff_roles : comma/space separated role ids (record admins)
 *  - guild_settings.staff_roles     : JSON array (or list) of staff role ids
 *  - guild_settings.staff_role      : single staff role id
 */
'use strict';

const { PermissionFlagsBits } = require('discord.js');

function parseRoleList(raw, asJson) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.map(v => String(v)).filter(Boolean);
  const s = String(raw).trim();
  if (!s) return [];
  if (asJson || s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) return arr.map(v => String(v)).filter(Boolean);
    } catch (e) {}
  }
  return s.split(/[,;\s]+/)
    .map(v => String(v).replace(/[<@&>]/g, '').trim())
    .filter(Boolean);
}

function resolveAccess(member, settings) {
  const s = settings || {};
  const perms = member && member.permissions;
  const roles = member && member.roles && member.roles.cache;
  const isOwner = !!(member && member.guild && member.id === member.guild.ownerId);
  const isAdmin = !!(perms && (perms.has(PermissionFlagsBits.Administrator) || perms.has(PermissionFlagsBits.ManageGuild)));
  const adminRoleIds = parseRoleList(s.mod_staff_roles, false);
  const staffRoleIds = [
    ...parseRoleList(s.staff_roles, true),
    ...parseRoleList(s.staff_role, false),
    ...adminRoleIds,
  ];
  const hasAnyRole = (ids) => !!(roles && ids.length && ids.some(id => roles.has(id)));
  const hasModPerm = !!(perms && (
    perms.has(PermissionFlagsBits.ModerateMembers) ||
    perms.has(PermissionFlagsBits.KickMembers) ||
    perms.has(PermissionFlagsBits.BanMembers) ||
    perms.has(PermissionFlagsBits.ManageMessages)
  ));
  const isRecordAdmin = isOwner || isAdmin || hasAnyRole(adminRoleIds);
  const isStaff = isRecordAdmin || hasModPerm || hasAnyRole(staffRoleIds);
  return {
    isOwner,
    isAdmin,
    isRecordAdmin,
    isStaff,
    adminRoleIds,
    staffRoleIds,
    hasAnyRole,
  };
}

module.exports = { parseRoleList, resolveAccess };
