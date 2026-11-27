export const systemMessageTypes = new Set(['e2e_notification', 'notification_template', 'protocol', 'gp2']);
export const systemMessageSQL = "'e2e_notification','notification_template','protocol','gp2'";
export const waitingMessage = '[消息内容等待手机同步]';
export function isSystemMessage(message) { return systemMessageTypes.has(message?.type); }
export function isPendingContent(message) {
  return ['ciphertext', 'biz_content_placeholder'].includes(message?.type) || (message?.type === 'unknown' && (!message.body || message.body === '[unknown]')) || (!message?.body && (!message?.type || message.type === 'chat')) || message?.body === waitingMessage;
}
