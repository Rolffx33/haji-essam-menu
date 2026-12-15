package com.hajiessam.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Classic Bluetooth (SPP / RFCOMM) receipt printers, e.g. POS-5810, PT-210, MTP-II.
 * The printer must be paired in Android's Bluetooth settings first.
 */
@SuppressLint("MissingPermission")
@CapacitorPlugin(
    name = "ClassicPrinter",
    permissions = { @Permission(strings = { Manifest.permission.BLUETOOTH_CONNECT }, alias = "connect") }
)
public class ClassicPrinterPlugin extends Plugin {

    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private BluetoothSocket socket;
    private OutputStream out;

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    private boolean needsPermission() {
        return Build.VERSION.SDK_INT >= 31 && getPermissionState("connect") != PermissionState.GRANTED;
    }

    /* ---------- paired devices ---------- */

    @PluginMethod
    public void list(PluginCall call) {
        if (needsPermission()) { requestPermissionForAlias("connect", call, "listAfterPermission"); return; }
        doList(call);
    }

    @PermissionCallback
    private void listAfterPermission(PluginCall call) {
        if (needsPermission()) { call.reject("Bluetooth permission denied", "PERMISSION"); return; }
        doList(call);
    }

    private void doList(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null) { call.reject("No Bluetooth on this device", "NO_BT"); return; }
        if (!a.isEnabled()) { call.reject("Bluetooth is off", "OFF"); return; }
        JSArray arr = new JSArray();
        for (BluetoothDevice d : a.getBondedDevices()) {
            JSObject o = new JSObject();
            o.put("address", d.getAddress());
            o.put("name", d.getName() == null ? "" : d.getName());
            o.put("type", d.getType()); // 1 classic, 2 LE, 3 dual
            arr.put(o);
        }
        JSObject r = new JSObject();
        r.put("devices", arr);
        call.resolve(r);
    }

    /* ---------- connect ---------- */

    @PluginMethod
    public void connect(PluginCall call) {
        if (needsPermission()) { requestPermissionForAlias("connect", call, "connectAfterPermission"); return; }
        doConnect(call);
    }

    @PermissionCallback
    private void connectAfterPermission(PluginCall call) {
        if (needsPermission()) { call.reject("Bluetooth permission denied", "PERMISSION"); return; }
        doConnect(call);
    }

    private void doConnect(PluginCall call) {
        final String address = call.getString("address");
        final BluetoothAdapter a = adapter();
        if (a == null || address == null || !BluetoothAdapter.checkBluetoothAddress(address)) { call.reject("Bad address", "ADDRESS"); return; }
        if (!a.isEnabled()) { call.reject("Bluetooth is off", "OFF"); return; }
        io.execute(() -> {
            close();
            BluetoothDevice d = a.getRemoteDevice(address);
            try { a.cancelDiscovery(); } catch (Exception ignored) {}
            BluetoothSocket s = null;
            Exception last = null;
            for (int attempt = 0; attempt < 3 && s == null; attempt++) {
                BluetoothSocket t = null;
                try {
                    if (attempt == 0) t = d.createRfcommSocketToServiceRecord(SPP);
                    else if (attempt == 1) t = d.createInsecureRfcommSocketToServiceRecord(SPP);
                    else {
                        Method m = d.getClass().getMethod("createRfcommSocket", int.class);
                        t = (BluetoothSocket) m.invoke(d, 1);
                    }
                    t.connect();
                    s = t;
                } catch (Exception e) {
                    last = e;
                    if (t != null) try { t.close(); } catch (IOException ignored) {}
                }
            }
            if (s == null) { call.reject("Could not connect: " + (last == null ? "" : last.getMessage()), "CONNECT"); return; }
            try {
                socket = s;
                out = s.getOutputStream();
            } catch (IOException e) {
                close();
                call.reject("Could not open stream", "CONNECT");
                return;
            }
            JSObject r = new JSObject();
            r.put("name", d.getName() == null ? "" : d.getName());
            r.put("address", address);
            call.resolve(r);
        });
    }

    /* ---------- write ---------- */

    @PluginMethod
    public void write(PluginCall call) {
        final String b64 = call.getString("data");
        if (b64 == null) { call.reject("No data", "DATA"); return; }
        final byte[] data = Base64.decode(b64, Base64.DEFAULT);
        io.execute(() -> {
            if (out == null) { call.reject("Not connected", "NOT_CONNECTED"); return; }
            try {
                // ~20 KB/s: faster than the printer prints, slow enough for its small buffer
                for (int i = 0; i < data.length; i += 512) {
                    out.write(data, i, Math.min(512, data.length - i));
                    out.flush();
                    Thread.sleep(25);
                }
                call.resolve();
            } catch (Exception e) {
                close();
                call.reject("Write failed", "WRITE");
            }
        });
    }

    @PluginMethod
    public void isConnected(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", socket != null && socket.isConnected());
        call.resolve(r);
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        io.execute(() -> { close(); call.resolve(); });
    }

    private void close() {
        try { if (out != null) out.close(); } catch (IOException ignored) {}
        try { if (socket != null) socket.close(); } catch (IOException ignored) {}
        out = null;
        socket = null;
    }

    @Override
    protected void handleOnDestroy() {
        close();
        io.shutdown();
    }
}
