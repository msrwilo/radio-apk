package com.lafortalezaceramica.launcher;

import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;

/**
 * Cliente manual (sin .aidl) de ICanBusServiceFeature, expuesto por
 * com.qf.vehicle.service.VehicleService. Solo implementa las dos llamadas
 * que necesitamos: darse de alta ante el servicio y suscribirse a los
 * paquetes de carrocería (velocidad, etc.). El codigo de transaccion de
 * cada metodo viene de las constantes TRANSACTION_* reales del binder
 * original (initCanbusSdkConfig=1, addCarbodyStateCallBack=11).
 */
public class CanbusFeatureClient {

    private static final String DESCRIPTOR = "com.qf.vehicle.service.ICanBusServiceFeature";
    private static final int TRANSACTION_initCanbusSdkConfig = 1;
    private static final int TRANSACTION_addSWCAngleCallBack = 7;
    private static final int TRANSACTION_addCarbodyStateCallBack = 11;
    private static final int TRANSACTION_addCanbusRawDataCallBack = 21;
    private static final int TRANSACTION_queryCanbusData = 24;

    private final IBinder remote;

    public CanbusFeatureClient(IBinder remote) {
        this.remote = remote;
    }

    public void initCanbusSdkConfig(byte demandType, String name, String serialNumber) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeByte(demandType);
            data.writeString(name);
            data.writeString(serialNumber);
            remote.transact(TRANSACTION_initCanbusSdkConfig, data, reply, 0);
            reply.readException();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public void addCarbodyStateCallBack(CanbusCallback callback) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeStrongBinder(callback.asBinder());
            remote.transact(TRANSACTION_addCarbodyStateCallBack, data, reply, 0);
            reply.readException();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    /** Angulo del volante (paquete tipo 6). */
    public void addSwcAngleCallBack(CanbusCallback callback) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeStrongBinder(callback.asBinder());
            remote.transact(TRANSACTION_addSWCAngleCallBack, data, reply, 0);
            reply.readException();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public void addCanbusRawDataCallBack(CanbusCallback callback) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeStrongBinder(callback.asBinder());
            remote.transact(TRANSACTION_addCanbusRawDataCallBack, data, reply, 0);
            reply.readException();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }

    public void queryCanbusData(byte tipo) throws RemoteException {
        Parcel data = Parcel.obtain();
        Parcel reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(DESCRIPTOR);
            data.writeByte(tipo);
            remote.transact(TRANSACTION_queryCanbusData, data, reply, 0);
            reply.readException();
        } finally {
            reply.recycle();
            data.recycle();
        }
    }
}
