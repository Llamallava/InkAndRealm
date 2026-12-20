using System.Globalization;
using System.Text.Json;

namespace InkAndRealm.Shared.Structures;

// The tiny expression language of structure-styles.json: numbers, h (the wall's height), t (its
// thickness), + - * / ( ), unary minus, min(a, b) and max(a, b). ts/src/shared/structureStyles.ts
// evaluates the same text the same way (StructureStylesTests checks both agree).
public static class StructureExpr
{
    // A JSON value that is a number or an expression string, as text (null when absent).
    public static string? Text(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Number => element.GetDouble().ToString(CultureInfo.InvariantCulture),
        JsonValueKind.String => element.GetString(),
        _ => null
    };

    public static float Eval(string? text, float h, float t, float fallback = 0f)
    {
        if (string.IsNullOrWhiteSpace(text)) return fallback;
        try
        {
            var parser = new Parser(text, h, t);
            var value = parser.Expression();
            parser.End();
            return double.IsFinite(value) ? (float)value : fallback;
        }
        catch (FormatException)
        {
            return fallback;
        }
    }

    // True when the text parses (checked when the styles load).
    public static bool IsValid(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        try
        {
            var parser = new Parser(text, 1, 1);
            parser.Expression();
            parser.End();
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private sealed class Parser(string text, double h, double t)
    {
        private int _i;

        public void End()
        {
            Skip();
            if (_i < text.Length) throw new FormatException($"Unexpected '{text[_i]}' in \"{text}\".");
        }

        public double Expression()
        {
            var value = Term();
            while (true)
            {
                Skip();
                if (Eat('+')) value += Term();
                else if (Eat('-')) value -= Term();
                else return value;
            }
        }

        private double Term()
        {
            var value = Unary();
            while (true)
            {
                Skip();
                if (Eat('*')) value *= Unary();
                else if (Eat('/'))
                {
                    var d = Unary();
                    value = d == 0 ? 0 : value / d;
                }
                else return value;
            }
        }

        private double Unary()
        {
            Skip();
            if (Eat('-')) return -Unary();
            if (Eat('+')) return Unary();
            return Atom();
        }

        private double Atom()
        {
            Skip();
            if (Eat('('))
            {
                var inner = Expression();
                Expect(')');
                return inner;
            }
            if (_i < text.Length && (char.IsDigit(text[_i]) || text[_i] == '.'))
            {
                var start = _i;
                while (_i < text.Length && (char.IsDigit(text[_i]) || text[_i] == '.')) _i++;
                return double.Parse(text.AsSpan(start, _i - start), NumberStyles.Float, CultureInfo.InvariantCulture);
            }
            if (_i < text.Length && char.IsLetter(text[_i]))
            {
                var start = _i;
                while (_i < text.Length && char.IsLetter(text[_i])) _i++;
                var name = text[start.._i];
                switch (name)
                {
                    case "h": return h;
                    case "t": return t;
                    case "min":
                    case "max":
                    {
                        Skip();
                        Expect('(');
                        var a = Expression();
                        Skip();
                        Expect(',');
                        var b = Expression();
                        Skip();
                        Expect(')');
                        return name == "min" ? Math.Min(a, b) : Math.Max(a, b);
                    }
                    default: throw new FormatException($"Unknown name '{name}' in \"{text}\".");
                }
            }
            throw new FormatException($"Expected a value in \"{text}\".");
        }

        private void Skip()
        {
            while (_i < text.Length && char.IsWhiteSpace(text[_i])) _i++;
        }

        private bool Eat(char c)
        {
            if (_i < text.Length && text[_i] == c)
            {
                _i++;
                return true;
            }
            return false;
        }

        private void Expect(char c)
        {
            Skip();
            if (!Eat(c)) throw new FormatException($"Expected '{c}' in \"{text}\".");
        }
    }
}
