/**
 * Answers Dues' "Receive or clear" sheet (D-109) in a Jest test like a user: the sheet opens through
 * UIManager.showModalWithHtml; this puts its HTML on the page, picks a choice and fills its fields.
 * @param {*} UIManager
 * @param {*} OutstandingManager
 * @param {{choice?: 'receive'|'clear'|'writeOff', amount?: number|string, method?: string, cash?: number|string,
 *   clearMethod?: string, reason?: string, ok?: boolean, seen?: Function}} answer
 *   `reason`: the Mark as cleared note, or the write-off reason (undefined keeps the one filled in)
 * @returns {jest.SpyInstance}
 */
function answerDueSheet(UIManager, OutstandingManager, answer = {}) {
    return jest.spyOn(UIManager, 'showModalWithHtml').mockImplementation(async (html, title, cancel, opts) => {
        let box = document.getElementById('modalMessage');
        if (!box) {
            box = document.createElement('div');
            box.id = 'modalMessage';
            document.body.appendChild(box);
        }
        box.innerHTML = html;
        if (answer.choice) OutstandingManager.setClearChoice(answer.choice);
        const choice = answer.choice || OutstandingManager.clearSheet?.choice;
        if (choice === 'receive') {
            if (answer.amount !== undefined) {
                document.getElementById('ppAmount').value = String(answer.amount);
                OutstandingManager.partyPayFill();
            }
            if (answer.method) document.querySelector(`input[name="partyPayMethod"][value="${answer.method}"]`).checked = true;
            if (answer.cash !== undefined) document.getElementById('ppCash').value = String(answer.cash);
        } else if (choice === 'clear') {
            if (answer.clearMethod) document.querySelector(`input[name="clearMethod"][value="${answer.clearMethod}"]`).checked = true;
            if (answer.reason !== undefined) document.getElementById('clearReason').value = answer.reason;
        } else if (choice === 'writeOff' && answer.reason !== undefined) {
            document.getElementById('writeOffReason').value = answer.reason;
        }
        if (answer.seen) answer.seen({ html, title, opts, choice });
        return answer.ok !== false;
    });
}

module.exports = { answerDueSheet };
