const launcher = document.querySelector('#assistant-launcher');
const panel = document.querySelector('#assistant-panel');
const closeButton = document.querySelector('#assistant-close');
const form = document.querySelector('#assistant-form');
const input = document.querySelector('#assistant-input');
const sendButton = document.querySelector('#assistant-send');
const messageList = document.querySelector('#assistant-messages');
const status = document.querySelector('#assistant-status');

const conversation = [];

function setOpen(isOpen) {
	panel.hidden = !isOpen;
	launcher.setAttribute('aria-expanded', String(isOpen));
	if (isOpen) input.focus();
	else launcher.focus();
}

function addMessage(role, content) {
	const message = document.createElement('div');
	message.className = 'assistant-message';
	message.dataset.role = role;
	message.textContent = content;
	messageList.append(message);
	messageList.scrollTop = messageList.scrollHeight;
}

function recentMessages() {
	const selected = [];
	let characterCount = 0;
	for (const message of conversation.slice(-8).reverse()) {
		if (characterCount + message.content.length > 8000) break;
		selected.push(message);
		characterCount += message.content.length;
	}
	return selected.reverse();
}

launcher.addEventListener('click', () => setOpen(panel.hidden));
closeButton.addEventListener('click', () => setOpen(false));
document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && !panel.hidden) setOpen(false);
});

form.addEventListener('submit', async (event) => {
	event.preventDefault();
	const content = input.value.trim();
	if (!content || sendButton.disabled) return;

	conversation.push({ role: 'user', content });
	addMessage('user', content);
	input.value = '';
	input.disabled = true;
	sendButton.disabled = true;
	status.textContent = 'Thinking…';

	try {
		const response = await fetch('/api/chat/completions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ messages: recentMessages() }),
			signal: AbortSignal.timeout(50000)
		});
		const result = await response.json().catch(() => null);
		if (!response.ok) throw new Error(result?.error || 'The assistant could not reply. Please try again.');
		const reply = result?.choices?.[0]?.message?.content;
		if (typeof reply !== 'string' || !reply.trim()) throw new Error('The assistant returned an empty reply. Please try again.');
		conversation.push({ role: 'assistant', content: reply.trim() });
		addMessage('assistant', reply.trim());
		if (conversation.length > 24) conversation.splice(0, conversation.length - 24);
		status.textContent = '';
	} catch (error) {
		status.textContent = error.name === 'TimeoutError'
			? 'That is taking a while. Please try again.'
			: (error.message || 'The assistant could not reply. Please try again.');
	} finally {
		input.disabled = false;
		sendButton.disabled = false;
		input.focus();
	}
});
