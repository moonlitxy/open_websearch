export interface SearchResult {
    title: string;
    url: string;
    description: string;
    source: string;
    engine: string;
}

export interface SearchResultBaidu {
    url_information: {
        name: string;
        time: string;
        url: string;
        source: string;
        icon: string;
        engine: string;
    };
    base_snippet: string;
    deep_links: string[];
}