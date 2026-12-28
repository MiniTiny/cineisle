import java.io.File
import kotlinx.serialization.*
import kotlinx.serialization.descriptors.*
import kotlinx.serialization.json.*
import org.jellyfin.sdk.model.api.BaseItemDto
import org.jellyfin.sdk.model.api.BaseItemDtoQueryResult

@OptIn(ExperimentalSerializationApi::class)
fun main(args: Array<String>) {
    val wire = Json { ignoreUnknownKeys = true; allowSpecialFloatingPointValues = true }
    val defaults = Json { encodeDefaults = true }
    val definitions = linkedMapOf<String, JsonElement>()
    val pending = mutableListOf<SerialDescriptor>()
    fun minimal(d: SerialDescriptor): JsonElement {
        if (d.isNullable) return JsonNull
        return when (d.kind) {
            PrimitiveKind.STRING, PrimitiveKind.CHAR -> JsonPrimitive(if (d.serialName == "UUID") "00000000-0000-0000-0000-000000000000" else "")
            PrimitiveKind.BOOLEAN -> JsonPrimitive(false)
            PrimitiveKind.BYTE, PrimitiveKind.SHORT, PrimitiveKind.INT, PrimitiveKind.LONG, PrimitiveKind.FLOAT, PrimitiveKind.DOUBLE -> JsonPrimitive(0)
            SerialKind.ENUM -> JsonPrimitive(d.getElementName(0))
            StructureKind.LIST -> JsonArray(emptyList())
            StructureKind.MAP -> JsonObject(emptyMap())
            StructureKind.CLASS, StructureKind.OBJECT -> buildJsonObject {
                for (i in 0 until d.elementsCount) if (!d.isElementOptional(i)) put(d.getElementName(i), minimal(d.getElementDescriptor(i)))
            }
            else -> error("Unsupported minimal descriptor: ${d.serialName} ${d.kind}")
        }
    }
    fun reference(d: SerialDescriptor): JsonElement = buildJsonObject {
        put("name", d.serialName.removeSuffix("?")); put("kind", d.kind.toString()); put("nullable", d.isNullable)
        when (d.kind) {
            StructureKind.CLASS, StructureKind.OBJECT -> {
                val name = d.serialName.removeSuffix("?")
                if (!definitions.containsKey(name)) { definitions[name] = JsonNull; pending.add(d) }
            }
            StructureKind.LIST -> put("item", reference(d.getElementDescriptor(0)))
            StructureKind.MAP -> { put("key", reference(d.getElementDescriptor(0))); put("value", reference(d.getElementDescriptor(1))) }
            SerialKind.ENUM -> put("values", JsonArray((0 until d.elementsCount).map { JsonPrimitive(d.getElementName(it)) }))
            else -> Unit
        }
    }
    val root = reference(BaseItemDto.serializer().descriptor)
    val queryRoot = reference(BaseItemDtoQueryResult.serializer().descriptor)
    while (pending.isNotEmpty()) {
        val descriptor = pending.removeAt(0); val name = descriptor.serialName.removeSuffix("?")
        val clazz = Class.forName(name)
        val companion = clazz.getField("Companion").get(null)
        @Suppress("UNCHECKED_CAST")
        val serializer = companion.javaClass.methods.first { it.name == "serializer" && it.parameterCount == 0 }.invoke(companion) as KSerializer<Any>
        val required = minimal(serializer.descriptor)
        val sample = wire.decodeFromJsonElement(serializer, required)
        val defaultPayload = defaults.encodeToJsonElement(serializer, sample).jsonObject
        val minimalPayload = Json.encodeToJsonElement(serializer, sample).jsonObject
        definitions[name] = buildJsonObject {
            put("fields", buildJsonArray {
                for (i in 0 until descriptor.elementsCount) add(buildJsonObject {
                    val field = descriptor.getElementName(i)
                    put("field", field); put("optional", descriptor.isElementOptional(i)); put("type", reference(descriptor.getElementDescriptor(i)))
                    if (descriptor.isElementOptional(i)) put("default", defaultPayload.getValue(field))
                })
            })
            put("minimalInput", required); put("minimalEncoded", minimalPayload)
        }
    }
    val output = buildJsonObject {
        put("sdkVersion", "1.4.6"); put("kotlinVersion", KotlinVersion.CURRENT.toString()); put("serializationVersion", "1.6.2")
        put("root", root); put("queryRoot", queryRoot); put("definitions", JsonObject(definitions)); put("complete", true)
    }
    File(args[0]).writeText(output.toString() + "\n")
    println("SDK schema extracted: ${definitions.size} model definitions")
}
