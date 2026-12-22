/**
 * @fileoverview Printer setup (#130): 58/80 mm paper, one-tap Print (D-081),
 * several saved printers, Bluetooth off, and one Test Print at a time.
 */
import fs from 'fs';
import path from 'path';
import { PrinterService, loadReceiptDrawing } from '../services/printer.js';
import { PurchaseManager } from '../modules/purchase.js';
import { SettingsManager } from '../modules/settings.js';
import { UIManager } from '../ui/ui-manager.js';
import { AppState } from '../utils/state.js';
import {
    forgetPrinter, MAX_SAVED_PRINTERS, normalizePrinterSettings, paperDots, setPaperWidth, usePrinter
} from '../utils/printer-settings.js';

// The receipt drawing is imported on the first print (#59)
beforeAll(() => loadReceiptDrawing());

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'templates', 'settings.html'), 'utf8');

function fakeContext(canvas) {
    return {
        canvas,
        font: '',
        fillStyle: '',
        textAlign: 'left',
        scale: jest.fn(),
        fillRect: jest.fn(),
        fillText: jest.fn(),
        drawImage: jest.fn(),
        measureText: (s) => ({ width: String(s).length * 8 }),
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) })
    };
}

function mockPlugin({ enabled = true, enableOk = true } = {}) {
    window.bluetoothSerial = {
        connect: jest.fn((id, ok) => ok()),
        disconnect: jest.fn((ok) => ok()),
        isConnected: jest.fn((ok) => ok()),
        isEnabled: jest.fn((ok, fail) => (enabled ? ok() : fail())),
        enable: jest.fn((ok, fail) => (enableOk ? ok() : fail('refused'))),
        list: jest.fn((ok) => ok([])),
        write: jest.fn((bytes, ok) => ok())
    };
}

const bill = {
    billNumber: 'P-7',
    date: '2026-11-01T10:00:00',
    items: [{ name: 'Rice', qty: 10, rate: 20, total: 200 }],
    billTotal: 200,
    isPurchase: true
};

let modal;
let getContext;

beforeEach(() => {
    document.body.innerHTML = TEMPLATE;
    document.getElementById('bluetoothPrinterSection').style.display = 'block';
    delete window.bluetoothSerial;
    localStorage.clear();
    PrinterService.manager.device = null;
    PrinterService.manager.printerName = null;
    PrinterService.manager.link.stopped = false;
    PrinterService.manager.link.lastDevice = null;
    PrinterService.manager.link.status.bluetoothOff = false;
    PrinterService.manager.link.sleep = () => Promise.resolve();
    AppState.printerSettings = { enabled: true, deviceId: null, deviceName: null };
    modal = jest.spyOn(UIManager, 'showModal').mockResolvedValue(true);
    jest.spyOn(UIManager, 'showToast').mockImplementation(() => {});
    jest.spyOn(UIManager, 'showLoading').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hideLoading').mockImplementation(() => {});
    jest.spyOn(UIManager, 'hapticFeedback').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () { return fakeContext(this); };
});

afterEach(() => {
    delete window.bluetoothSerial;
    HTMLCanvasElement.prototype.getContext = getContext;
});

describe('printer settings (pure)', () => {
    test('an old single-printer setting becomes a saved 58 mm printer in use', () => {
        const s = normalizePrinterSettings({ enabled: true, deviceId: 'AA', deviceName: 'Shop', paperWidth: 48 });
        expect(s).toEqual({
            enabled: true, deviceId: 'AA', deviceName: 'Shop',
            printers: [{ deviceId: 'AA', deviceName: 'Shop', widthMm: 58 }],
            receipt: { footer: '', qr: false, lang: 'mixed', density: 'normal' },
            appLogo: true
        });
        expect(normalizePrinterSettings(null)).toMatchObject({ enabled: true, deviceId: null, printers: [] });
    });

    test('the printer switch is on when unset (D-088); an explicit off is kept', () => {
        expect(normalizePrinterSettings({}).enabled).toBe(true);
        expect(normalizePrinterSettings({ enabled: false }).enabled).toBe(false);
    });

    test('paper width maps to dots; anything else is 58 mm', () => {
        expect(paperDots(58)).toBe(384);
        expect(paperDots(80)).toBe(576);
        expect(paperDots(undefined)).toBe(384);
        expect(paperDots(110)).toBe(384);
    });

    test('use / width / forget keep a short list and the width of a known printer', () => {
        let s = usePrinter({}, { deviceId: 'A', deviceName: 'Counter' });
        s = setPaperWidth(s, 'A', 80);
        s = usePrinter(s, { deviceId: 'B', deviceName: 'Godown' });
        expect(s.deviceId).toBe('B');
        expect(s.printers.map(p => p.deviceId)).toEqual(['B', 'A']);
        s = usePrinter(s, { deviceId: 'A' });
        expect(s).toMatchObject({ deviceId: 'A', deviceName: 'Counter' });
        expect(s.printers[0]).toEqual({ deviceId: 'A', deviceName: 'Counter', widthMm: 80 });
        expect(forgetPrinter(s, 'B')).toMatchObject({ deviceId: 'A', printers: [{ deviceId: 'A' }] });
        expect(forgetPrinter(s, 'A')).toMatchObject({ deviceId: null, deviceName: null, printers: [{ deviceId: 'B' }] });
        for (let i = 0; i < 9; i++) s = usePrinter(s, { deviceId: `X${i}` });
        expect(s.printers).toHaveLength(MAX_SAVED_PRINTERS);
    });
});

describe('80 mm paper', () => {
    test('the bill is drawn 576 dots wide, scaled from the 58 mm layout', () => {
        const { canvas, height } = PrinterService.manager._renderBillCanvas(bill, 576);
        expect(canvas.width).toBe(576);
        const plain = PrinterService.manager._renderBillCanvas(bill, 384);
        expect(plain.canvas.width).toBe(384);
        expect(height).toBe(Math.ceil(plain.height * 1.5));

        const bytes = PrinterService.manager.billBytes(bill, 576);
        expect([bytes[9], bytes[10]]).toEqual([72, 0]);
        expect([PrinterService.manager.billBytes(bill)[9]]).toEqual([48]);
    });

    test('a print job uses the width of the printer in use', async () => {
        mockPlugin();
        AppState.printerSettings = setPaperWidth(usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'Wide' }), 'A', 80);
        const send = jest.spyOn(PrinterService.manager.link, 'send');
        expect(await PrinterService.printBill(bill)).toBe(true);
        const bytes = send.mock.calls[0][0];
        expect([bytes[9], bytes[10]]).toEqual([72, 0]);
    });

    test('an already drawn receipt canvas is scaled up to 576 dots', async () => {
        mockPlugin();
        AppState.printerSettings = setPaperWidth(usePrinter({ enabled: true }, { deviceId: 'A' }), 'A', 80);
        const canvas = document.createElement('canvas');
        canvas.width = 384;
        canvas.height = 100;
        const send = jest.spyOn(PrinterService.manager.link, 'send');
        await PrinterService.printCanvas(canvas, 'r.png', 'Receipt');
        const bytes = send.mock.calls[0][0];
        expect(bytes[9]).toBe(72);
        expect(bytes[11] + bytes[12] * 256).toBe(150);
    });
});

describe('one-tap Print (D-081)', () => {
    const listOf = (devices) => { window.bluetoothSerial.list = jest.fn((ok) => ok(devices)); };

    beforeEach(() => {
        document.body.innerHTML = '';
        mockPlugin();
    });

    test('a remembered printer prints at once: no preview, nothing asked', async () => {
        AppState.printerSettings = { ...usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'P' }), previewFirst: true };
        expect(await PrinterService.beforeSavePrint()).toBe('print');
        expect(await PrinterService.printBill(bill)).toBe(true);
        expect(window.bluetoothSerial.connect).toHaveBeenCalledWith('A', expect.any(Function), expect.any(Function));
        expect(window.bluetoothSerial.write).toHaveBeenCalledTimes(1);
        expect(modal).not.toHaveBeenCalled();
        expect(document.querySelector('.print-preview')).toBeNull();
    });

    test('after Disconnect or with the switch off, the last saved printer is used again and stays in use', async () => {
        await SettingsManager.connectToPrinter('A', 'Counter');
        await SettingsManager.disconnectPrinter();
        AppState.printerSettings = { ...PrinterService.settings(), enabled: false };
        modal.mockClear();
        expect(await PrinterService.beforeSavePrint()).toBe('print');
        expect(modal).not.toHaveBeenCalled();
        expect(PrinterService.settings()).toMatchObject({ enabled: true, deviceId: 'A' });
        expect(PrinterService.manager.link.stopped).toBe(false);
        expect(localStorage.getItem('printerDisconnected')).toBeNull();
        expect(JSON.parse(localStorage.getItem('printerSettings')).deviceId).toBe('A');
        expect(await PrinterService.printBill(bill)).toBe(true);
    });

    test('no printer saved: the only paired device is used and remembered', async () => {
        listOf([{ address: 'BT-1', name: 'Thermal' }]);
        expect(await PrinterService.beforeSavePrint()).toBe('print');
        expect(PrinterService.settings()).toMatchObject({ deviceId: 'BT-1', deviceName: 'Thermal' });
        expect(modal).not.toHaveBeenCalled();
    });

    test('no printer known (none or several paired): asks Save only / Cancel as before', async () => {
        listOf([]);
        expect(await PrinterService.beforeSavePrint()).toBe('save');
        listOf([{ address: 'X' }, { address: 'Y' }]);
        modal.mockResolvedValueOnce(false);
        expect(await PrinterService.beforeSavePrint()).toBe('cancel');
        expect(modal).toHaveBeenCalledTimes(2);
        expect(PrinterService.settings().deviceId).toBeNull();
    });

    test('a second tap while the first is still looking for the printer does nothing', async () => {
        let answer;
        window.bluetoothSerial.list = jest.fn((ok) => { answer = () => ok([{ address: 'BT-1' }]); });
        const first = PrinterService.beforeSavePrint();
        await new Promise(r => setTimeout(r, 0));
        expect(await PrinterService.beforeSavePrint()).toBe('cancel');
        answer();
        expect(await first).toBe('print');
    });

    describe('Billing Print', () => {
        let save;
        beforeEach(() => {
            AppState.printerSettings = usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'P' });
            PurchaseManager.setBillItems(bill.items);
            save = jest.spyOn(PurchaseManager, '_saveBill').mockImplementation(async (o) => { o.onWriteIssued(bill); return bill; });
        });
        afterEach(() => save.mockRestore());

        test('one tap saves once and prints on the remembered printer', async () => {
            await PurchaseManager.printBill();
            expect(save).toHaveBeenCalledTimes(1);
            expect(window.bluetoothSerial.write).toHaveBeenCalledTimes(1);
            expect(UIManager.showToast).toHaveBeenCalledWith('Bill saved and printed!');
        });

        test('a failed print keeps the bill saved and says so; the picture offers Print again', async () => {
            jest.spyOn(PrinterService.manager, 'generateBillCanvas').mockResolvedValue({ width: 384, height: 10, toDataURL: () => 'data:image/png;base64,' });
            window.bluetoothSerial.connect = jest.fn((id, ok, fail) => fail('off'));
            const done = PurchaseManager.printBill();
            await new Promise(r => setTimeout(r, 20));
            const close = [...document.querySelectorAll('button')].find(b => b.textContent === 'Close');
            expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Print')).toBe(true);
            close.click();
            await done;
            expect(save).toHaveBeenCalledTimes(1);
            expect(UIManager.showToast).toHaveBeenCalledWith(expect.stringMatching(/not printed/i), 'warning', 6000);
        });

        test('a second tap while saving does not save again', async () => {
            let finish;
            save.mockImplementation((o) => new Promise((r) => { finish = () => { o.onWriteIssued(bill); r(bill); }; }));
            const first = PurchaseManager.printBill();
            await new Promise(r => setTimeout(r, 0));
            await PurchaseManager.printBill();
            finish();
            await first;
            expect(save).toHaveBeenCalledTimes(1);
            expect(window.bluetoothSerial.write).toHaveBeenCalledTimes(1);
        });
    });
});

describe('several printers in Settings', () => {
    const rows = () => [...document.querySelectorAll('#savedPrintersList .saved-printer')];

    test('each connected printer is saved; Use switches, the width is per printer, Remove forgets', async () => {
        mockPlugin();
        await SettingsManager.connectToPrinter('A', 'Counter');
        await SettingsManager.connectToPrinter('B', 'Godown');
        expect(rows().map(r => r.dataset.deviceId)).toEqual(['B', 'A']);
        expect(rows()[0].textContent).toContain('in use');
        expect(rows()[0].querySelector('.saved-printer-use')).toBeNull();

        const width = rows()[1].querySelector('.saved-printer-width');
        width.value = '80';
        width.dispatchEvent(new Event('change'));
        expect(JSON.parse(localStorage.getItem('printerSettings')).printers.find(p => p.deviceId === 'A').widthMm).toBe(80);
        expect(PrinterService.paperDots()).toBe(384);

        rows()[1].querySelector('.saved-printer-use').click();
        await new Promise(r => setTimeout(r, 0));
        expect(window.bluetoothSerial.connect).toHaveBeenLastCalledWith('A', expect.any(Function), expect.any(Function));
        expect(PrinterService.settings().deviceId).toBe('A');
        expect(PrinterService.paperDots()).toBe(576);

        rows().find(r => r.dataset.deviceId === 'B').querySelector('.saved-printer-forget').click();
        await new Promise(r => setTimeout(r, 0));
        expect(rows().map(r => r.dataset.deviceId)).toEqual(['A']);
        expect(PrinterService.settings().deviceId).toBe('A');
    });

    test('Disconnect keeps the printer saved, with none in use', async () => {
        mockPlugin();
        await SettingsManager.connectToPrinter('A', 'Counter');
        await SettingsManager.disconnectPrinter();
        expect(PrinterService.settings()).toMatchObject({ deviceId: null, printers: [{ deviceId: 'A' }] });
        expect(rows()).toHaveLength(1);
        expect(rows()[0].querySelector('.saved-printer-use')).not.toBeNull();
    });

    test('printer names are escaped', async () => {
        mockPlugin();
        await SettingsManager.connectToPrinter('A', '<b>x</b>');
        expect(document.getElementById('savedPrintersList').innerHTML).not.toContain('<b>x</b>');
    });
});

describe('Bluetooth off or missing', () => {
    test('the status says Bluetooth is off and Test Print is hidden', async () => {
        mockPlugin({ enabled: false });
        AppState.printerSettings = usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'P' });
        await SettingsManager.updatePrinterStatus();
        const status = document.getElementById('printerStatusText');
        expect(status.dataset.state).toBe('bluetooth_off');
        expect(status.textContent).toContain('Bluetooth is off on this phone');
        expect(document.getElementById('testPrintBtn').style.display).toBe('none');
    });

    test('Scan asks Android to turn Bluetooth on, and explains when it stays off', async () => {
        mockPlugin({ enabled: false });
        AppState.printerSettings = usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'P' });
        await SettingsManager.updatePrinterStatus();
        await SettingsManager.scanBluetoothDevices();
        expect(window.bluetoothSerial.enable).toHaveBeenCalledTimes(1);
        expect(window.bluetoothSerial.list).toHaveBeenCalledTimes(1);
        expect(document.getElementById('printerStatusText').dataset.state).toBe('disconnected');
        expect(document.getElementById('testPrintBtn').style.display).toBe('');

        mockPlugin({ enabled: false, enableOk: false });
        await SettingsManager.scanBluetoothDevices();
        expect(window.bluetoothSerial.list).not.toHaveBeenCalled();
        expect(modal).toHaveBeenCalledWith(expect.stringContaining('Bluetooth is off, or this phone has no Bluetooth.'));
    });
});

describe('Nearby devices permission (Android 12+)', () => {
    afterEach(() => {
        delete window.cordova;
        delete window.Capacitor;
    });

    const permissions = (granted, asked = []) => ({
        plugins: {
            permissions: {
                BLUETOOTH_CONNECT: 'android.permission.BLUETOOTH_CONNECT',
                BLUETOOTH_SCAN: 'android.permission.BLUETOOTH_SCAN',
                checkPermission: jest.fn((name, ok) => ok({ hasPermission: false })),
                requestPermission: jest.fn((name, ok) => { asked.push(name); ok({ hasPermission: granted }); })
            }
        }
    });

    test('Scan asks only for Nearby devices (connect and scan), never for location', async () => {
        mockPlugin();
        const asked = [];
        window.cordova = permissions(true, asked);
        await PrinterService.scanDevices();
        expect(asked).toEqual(['android.permission.BLUETOOTH_CONNECT', 'android.permission.BLUETOOTH_SCAN']);
        expect(window.bluetoothSerial.list).toHaveBeenCalledTimes(1);
    });

    test('refused: says how to allow it in Hindi or English, with a button to the app settings', async () => {
        mockPlugin();
        const openAppSettings = jest.fn(() => Promise.resolve({ opened: true }));
        window.Capacitor = { isNativePlatform: () => true, Plugins: { AppShell: { openAppSettings } } };
        window.cordova = permissions(false);
        await expect(PrinterService.scanDevices()).rejects.toMatchObject({ kind: 'permission' });
        expect(modal).toHaveBeenCalledWith(expect.stringContaining('Nearby devices'), 'Allow Nearby devices', true, { confirmLabel: 'Open settings' });
        expect(openAppSettings).toHaveBeenCalledTimes(1);
        expect(window.bluetoothSerial.list).not.toHaveBeenCalled();
    });
});

test('Test Print runs once while a test is printing; the button is disabled meanwhile', async () => {
    mockPlugin();
    AppState.printerSettings = usePrinter({ enabled: true }, { deviceId: 'A', deviceName: 'P' });
    let finish;
    jest.spyOn(PrinterService.manager, 'write').mockImplementation(() => new Promise(r => { finish = r; }));
    const first = SettingsManager.testPrint();
    await new Promise(r => setTimeout(r, 0));
    const btn = document.getElementById('testPrintBtn');
    expect(btn.disabled).toBe(true);
    expect(await SettingsManager.testPrint()).toBe(false);
    expect(PrinterService.manager.write).toHaveBeenCalledTimes(1);
    finish(true);
    expect(await first).toBe(true);
    expect(btn.disabled).toBe(false);
});
