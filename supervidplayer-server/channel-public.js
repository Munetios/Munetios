'use strict';

function publicIdentity(channel) {
  if (!channel) return null;
  return {
    id: channel.id, name: channel.name, username: channel.username, handle: channel.handle || channel.username,
    verified: channel.verified === true, profilePictureUrl: channel.profilePictureUrl || null
  };
}

module.exports = { publicIdentity };
