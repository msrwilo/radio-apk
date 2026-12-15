package com.lafortalezaceramica.launcher;

import android.os.Binder;
import android.os.IBinder;
import android.os.IInterface;
import android.os.Parcel;
import android.os.RemoteException;

/**
 * Reimplementacion manual (sin .aidl) del binder ICanBusServiceCallback.Stub
 * de com.qf.vehicle, para recibir los paquetes CarbodyState (velocidad, etc.)
 * sin depender del SDK privado del fabricante.
 */
public abstract class CanbusCallback extends Binder implements IInterface {

    private static final String DESCRIPTOR = "com.qf.vehicle.service.ICanBusServiceCallback";

    public CanbusCallback() {
        attachInterface(this, DESCRIPTOR);
    }

    @Override
    public IBinder asBinder() {
        return this;
    }

    public abstract void onGetPackedData(byte[] data);

    /** Tramas crudas del canbox que no son del formato 0x98 (solo diagnostico). */
    public void onGetSrcData(byte[] data) { }

    @Override
    protected boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
        if (code == 1) {
            data.enforceInterface(DESCRIPTOR);
            byte[] crudo = data.createByteArray();
            onGetSrcData(crudo);
            if (reply != null) reply.writeNoException();
            return true;
        }
        if (code == 2) {
            data.enforceInterface(DESCRIPTOR);
            byte[] packed = data.createByteArray();
            onGetPackedData(packed);
            if (reply != null) reply.writeNoException();
            return true;
        }
        if (code == 3) {
            data.enforceInterface(DESCRIPTOR);
            if (reply != null) reply.writeNoException();
            return true;
        }
        if (code == IBinder.INTERFACE_TRANSACTION) {
            if (reply != null) reply.writeString(DESCRIPTOR);
            return true;
        }
        return super.onTransact(code, data, reply, flags);
    }
}
