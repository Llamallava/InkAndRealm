using InkAndRealm.Shared;

namespace InkAndRealm.Client.Assets;

// Turns a saved map into the placed-object list the canvas renderer (mapDemo.js) draws.
// Shared by the viewer and the thumbnail pages so every placed-object type (including generic
// registry assets) shows up everywhere. The editor builds its own list from live, unsaved state.
public static class MapRenderFeatures
{
    public static List<MapPointFeatureDto> FromMap(MapDto map)
    {
        var features = new List<MapPointFeatureDto>();

        foreach (var tree in map.Trees ?? new List<TreeFeatureDto>())
        {
            features.Add(new MapPointFeatureDto
            {
                FeatureType = "Tree",
                X = tree.X,
                Y = tree.Y,
                StyleKey = tree.TreeType,
                AssetVersion = tree.AssetVersion,
                Size = NormalizeSize(tree.Size),
                Rotation = tree.Rotation,
                MirrorX = tree.MirrorX,
                Seed = tree.Seed
            });
        }

        foreach (var house in map.Houses ?? new List<HouseFeatureDto>())
        {
            features.Add(new MapPointFeatureDto
            {
                FeatureType = "House",
                X = house.X,
                Y = house.Y,
                StyleKey = house.HouseType,
                AssetVersion = house.AssetVersion,
                Size = NormalizeSize(house.Size),
                Rotation = house.Rotation,
                MirrorX = house.MirrorX,
                Seed = house.Seed
            });
        }

        foreach (var asset in map.Assets ?? new List<AssetFeatureDto>())
        {
            features.Add(new MapPointFeatureDto
            {
                FeatureType = "Asset",
                AssetType = asset.AssetType,
                X = asset.X,
                Y = asset.Y,
                StyleKey = asset.Style,
                Variant = asset.Variant,
                AssetVersion = asset.AssetVersion,
                Size = NormalizeSize(asset.Size),
                Rotation = asset.Rotation,
                MirrorX = asset.MirrorX,
                Seed = asset.Seed
            });
        }

        foreach (var character in map.Characters ?? new List<CharacterFeatureDto>())
        {
            features.Add(new MapPointFeatureDto
            {
                FeatureType = "Character",
                X = character.X,
                Y = character.Y,
                StyleKey = character.CharacterType,
                AssetVersion = character.AssetVersion,
                Size = 1f
            });
        }

        return features;
    }

    private static float NormalizeSize(float size) => float.IsFinite(size) && size > 0f ? size : 1f;
}
