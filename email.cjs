// SMTP credentials and authentication links stay on the server.
// Keeps the mail server's reason for a refusal, without addresses, keys or links.
const safeReply = reply => String(reply).replace(/https?:\/\/\S+/gi, '[link]').replace(/[^\s@<>"]+@[^\s@<>"]+/g, '[email]').replace(/\bre_\w+/g, '[key]').replace(/\s+/g, ' ').slice(0, 300);

module.exports = function createEmailSender({ env = process.env, smtp } = {}) {
  return async function sendMail(to, subject, html) {
    const fromAddress = env.MAIL_FROM?.trim() || env.SMTP_USER;
    const fromName = env.MAIL_FROM_NAME?.trim() || 'StockFlow';
    try {
      return await smtp.sendMail({ from: `"${fromName}" <${fromAddress}>`, to, subject, html });
    } catch (error) {
      if (error.response) {
        const domain = String(fromAddress).split('@')[1] || 'missing';
        console.error(`Mail server refused the message (sender domain: ${domain}): ${safeReply(error.response)}`);
      }
      throw error;
    }
  };
};
