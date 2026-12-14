package com.lafortalezaceramica.launcher;

import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;

/**
 * Cliente manual (sin .aidl) de org.prowl.torque.remote.ITorqueService, la
 * app Torque que ya lee el adaptador OBD2 del coche. Los codigos de
 * transaccion vienen del orden real de metodos de esa interfaz (cada uno
 * es su posicion, 1 = el primero).
 */
public class TorqueClient {

    private static final String DESCRIPTOR = "org.prowl.torque.remote.ITorqueService";
    private static final int TRANSACTION_getVersion = 1;
    private static final int TRANSACTION_isConnectedToECU = 15;
    private static final int TRANSACTION_listActivePIDs = 32;
    private static final int TRANSACTION_getPIDValuesAsDouble = 56;

    private final IBinder remote;

    public TorqueClient(IBinder remote) {
        this.remote = remote;
    }

    public int getVersion() throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            remote.transact(TRANSACTION_getVersion, data, reply, 0);
            reply.readException();
            return reply.readInt();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public boolean isConnectedToECU() throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            remote.transact(TRANSACTION_isConnectedToECU, data, reply, 0);
            reply.readException();
            return reply.readInt() != 0;
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public String[] listActivePIDs() throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            remote.transact(TRANSACTION_listActivePIDs, data, reply, 0);
            reply.readException();
            return reply.createStringArray();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public double[] getPIDValuesAsDouble(String[] pids) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeStringArray(pids);
            remote.transact(TRANSACTION_getPIDValuesAsDouble, data, reply, 0);
            reply.readException();
            return reply.createDoubleArray();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }
}
