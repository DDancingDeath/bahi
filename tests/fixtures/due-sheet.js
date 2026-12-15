/**
 * Answers Dues' "Receive or clear" sheet (D-109, D-110) in a Jest test like a user: the sheet opens through
 * UIManager.showModalWithHtml; this puts its HTML on the page, picks a tab and fills its fields.
 * `choice: 'writeOff'` is Clear due with "Not received: write off as loss" picked.
 * @param {*} UIManager
 * @param {*} OutstandingManager
 * @param {{choice?: 'receive'|'clear'|'writeOff', amount?: number|string, method?: string, cash?: number|string,
 *   clearMethod?: string, reason?: string, ok?: boolean, seen?: Function}} answer
 *   `reason`: the write-off reason (undefined keeps the one filled in)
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
        const writeOff = answer.choice === 'writeOff';
        const tab = writeOff ? 'clear' : answer.choice;
        if (tab) OutstandingManager.setClearChoice(tab);
        const choice = tab || OutstandingManager.clearSheet?.choice;
        const clearMethod = writeOff ? 'writeOff' : answer.clearMethod;
        if (choice === 'receive') {
            if (answer.amount !== undefined) {
                document.getElementById('ppAmount').value = String(answer.amount);
                OutstandingManager.partyPayFill();
            }
            if (answer.method) document.querySelector(`input[name="partyPayMethod"][value="${answer.method}"]`).checked = true;
            if (answer.cash !== undefined) document.getElementById('ppCash').value = String(answer.cash);
        } else if (choice === 'clear') {
            if (clearMethod) {
                document.querySelector(`input[name="clearMethod"][value="${clearMethod}"]`).checked = true;
                OutstandingManager.clearMethodChanged();
            }
            if (answer.reason !== undefined) document.getElementById('writeOffReason').value = answer.reason;
        }
        if (answer.seen) answer.seen({ html, title, opts, choice: writeOff ? 'writeOff' : choice });
        return answer.ok !== false;
    });
}

module.exports = { answerDueSheet };
