# Room creates the WorkManager database implementation through reflection.
-keep,allowoptimization class androidx.work.impl.WorkDatabase_Impl {
    <init>();
}

# WorkManager reopens pending jobs by the saved worker class name.
-keep,allowoptimization class expo.modules.backgroundtask.BackgroundTaskWork {
    <init>(android.content.Context, androidx.work.WorkerParameters);
}
