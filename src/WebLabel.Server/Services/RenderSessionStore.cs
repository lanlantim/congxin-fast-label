using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace WebLabel.Services;

public sealed record RenderSession(string Token, TemplateRecord Template, DateTimeOffset ExpiresAt);

public sealed class RenderSessionStore
{
    private readonly ConcurrentDictionary<string, RenderSession> _sessions = new();

    public RenderSession Create(TemplateRecord template, JsonElement data)
    {
        var values = data.ValueKind == JsonValueKind.Object
            ? data.EnumerateObject().ToDictionary(item => item.Name, item => item.Value.ToString(), StringComparer.OrdinalIgnoreCase)
            : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var content = JsonNode.Parse(template.ContentJson) ?? throw new ArgumentException("模板内容格式无效");
        Replace(content, values);
        var resolved = template with { ContentJson = content.ToJsonString() };
        var session = new RenderSession(Guid.NewGuid().ToString("N"), resolved, DateTimeOffset.UtcNow.AddMinutes(2));
        _sessions[session.Token] = session;
        return session;
    }

    public bool TryGet(string token, out RenderSession session)
    {
        if (_sessions.TryGetValue(token, out session!) && session.ExpiresAt > DateTimeOffset.UtcNow) return true;
        _sessions.TryRemove(token, out _); session = null!; return false;
    }

    public void Remove(string token) => _sessions.TryRemove(token, out _);

    private static void Replace(JsonNode node, IReadOnlyDictionary<string, string> values)
    {
        if (node is JsonObject obj)
        {
            foreach (var property in obj.ToArray())
                if (property.Value is JsonValue value && value.TryGetValue<string>(out var text)) obj[property.Key] = Regex.Replace(text, @"\{\{\s*([^{}]+?)\s*\}\}", match => values.TryGetValue(match.Groups[1].Value.Trim(), out var replacement) ? replacement : match.Value);
                else if (property.Value is not null) Replace(property.Value, values);
        }
        else if (node is JsonArray array) foreach (var child in array.Where(item => item is not null).Cast<JsonNode>()) Replace(child, values);
    }
}
