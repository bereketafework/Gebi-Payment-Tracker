# ---- Gebi R8 rules ---------------------------------------------------------------------------
-keepattributes *Annotation*, InnerClasses, Signature, Exceptions, EnclosingMethod, RuntimeVisibleAnnotations, AnnotationDefault
-renamesourcefileattribute SourceFile
-keepattributes SourceFile, LineNumberTable

# kotlinx.serialization: keep generated serializers and companion accessors of @Serializable classes
-keepclassmembers @kotlinx.serialization.Serializable class et.gebi.app.** {
    static ** Companion;
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class et.gebi.app.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class et.gebi.app.**$$serializer { *; }
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
# DTOs are (de)serialized by name; keep them intact for readable crash reports and reflection-free safety.
-keep class et.gebi.app.data.remote.** { *; }
-keep class et.gebi.app.parser.model.** { *; }

# Retrofit: keep service interface methods + generic signatures used for suspend return types
-keep,allowobfuscation,allowshrinking interface retrofit2.Call
-keep,allowobfuscation,allowshrinking class retrofit2.Response
-keep,allowobfuscation,allowshrinking class kotlin.coroutines.Continuation
-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}
-keep interface et.gebi.app.data.remote.GebiApi { *; }
-dontwarn retrofit2.**
-dontwarn kotlin.Unit
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.*

# OkHttp / Okio
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Socket.IO / Engine.IO (uses org.json from the Android framework)
-keep class io.socket.** { *; }
-dontwarn io.socket.**

# Google Tink (Ed25519 verify, AEAD keysets stored as protobuf)
-keep class com.google.crypto.tink.** { *; }
-keepclassmembers class * extends com.google.crypto.tink.shaded.protobuf.GeneratedMessageLite { <fields>; }
-dontwarn com.google.errorprone.annotations.**
-dontwarn com.google.api.client.**
-dontwarn org.joda.time.**
-dontwarn javax.annotation.concurrent.**

# ZXing scanner
-keep class com.journeyapps.barcodescanner.** { *; }
-dontwarn com.google.zxing.**

# WorkManager workers are instantiated by name through HiltWorkerFactory
-keep class * extends androidx.work.ListenableWorker { <init>(...); }
