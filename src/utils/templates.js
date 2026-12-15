const E = require('./emojis');
/**
 * @module Templates
 * Provides standardized Discord Markdown templates for bot announcements.
 */

const WINNER_TEMPLATE = (winnerName, gamePlayed, score) => {
    return `${E.star}${E.trophy} **${E.trophy} GRAND WINNER ANNOUNCEMENT! ${E.party}** ${E.trophy}${E.star}

*A monumental performance that will be remembered forever!*

---------------------------------------------

${E.party}${E.party} **CONGRATULATIONS TO OUR CHAMPION!** ${E.star}

${E.trophy} **WINNER NAME:** ${winnerName}
${E.rocket} **GAME PLAYED:** ${gamePlayed}
${E.speed} **FINAL SCORE:** ${score} ${E.speed}

***
*This victory is a testament to skill, dedication, and sheer brilliance. Keep dominating!*

${E.star}${E.autoroles} *The Bot Team* ${E.bot}.`;
};

module.exports = {
    WINNER_TEMPLATE
};