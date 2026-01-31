# GitHub Skills Indexer
 
> An AI-powered system for continuously indexing, organizing, and distributing Agent Skills from GitHub
 
## 📚 Documentation
 
- **[BRAINSTORM.md](BRAINSTORM.md)** - Comprehensive architecture design, research findings, and technical specifications
- **[POC_PLAN.md](POC_PLAN.md)** - Proof of concept implementation plan (1-2 weeks)
 
## 🎯 Project Vision
 
Build a system that:
1. **Scrapes** GitHub continuously for Agent Skills (Anthropic format)
2. **Indexes** skills using AI agents for intelligent hierarchical organization
3. **Organizes** skills in a tree structure (not flat lists) for better discovery
4. **Distributes** skills with easy installation and loading
 
## ✨ Key Innovations
 
### 🤖 AI-Managed Taxonomy
Unlike existing solutions (OpenSkills, SkillsMP) that use flat lists or static categories, we use Claude to:
- Semantically understand skill purposes
- Dynamically organize skills into an evolving tree structure
- Identify relationships (dependencies, alternatives, extensions)
- Adapt to new skill domains automatically
 
### 🌳 Hierarchical Organization
```
Development/
├── Languages/
│   ├── Python/
│   │   ├── Testing/
│   │   │   └── pytest-helper
│   │   └── Web-Frameworks/
│   │       └── fastapi-crud-generator
│   └── JavaScript/
│       └── React/
│           └── component-builder
└── Infrastructure/
    └── Docker/
        └── compose-manager
```
 
### 🔗 Multi-Dimensional Placement
Skills can exist in multiple taxonomy paths:
- `react-testing-helper` → Development/Frontend/React/Testing
- `react-testing-helper` → Development/Testing/Unit-Testing
- `react-testing-helper` → Languages/JavaScript/Testing-Tools
 
## 🏗️ Architecture Overview
 
```
GitHub Repos → Scraper → AI Agent Indexer → Database → API/CLI/Web UI
                           ↓
                    Taxonomy Manager
                    (rebalancing)
```
 
**Components:**
1. **GitHub Scraper** - Discovers SKILL.md files across repos
2. **AI Agent Indexer** - Categorizes skills using Claude
3. **Data Layer** - PostgreSQL + pgvector for storage & search
4. **API Service** - FastAPI with semantic search, taxonomy navigation
5. **CLI Tool** - Browse tree, search, install skills
6. **Web UI** - Visual browser with tree navigation (optional)
 
## 📊 Comparison with Existing Solutions
 
| Feature | OpenSkills | rscheiwe/open-skills | **Our Solution** |
|---------|-----------|---------------------|------------------|
| Organization | Flat directories | Flat with tags | **🌳 AI-managed tree** |
| Discovery | Manual/keyword | Vector search | **Tree + semantic + vector** |
| Installation | Git clone | API/library | **Smart dependency resolution** |
| Versioning | ❌ | ✅ | ✅ |
| Continuous Updates | ❌ | ❌ | **✅ Background scraping** |
| Relationships | ❌ | ❌ | **✅ Dependency graph** |
| Context-Aware | ❌ | ❌ | **✅ Project-based suggestions** |
 
## 🚀 Getting Started (POC)
 
See [POC_PLAN.md](POC_PLAN.md) for implementation details.
 
Quick start:
```bash
# 1. Setup
git clone <this-repo>
cd skillindex-poc
pip install -r requirements.txt
cp .env.example .env
# Add ANTHROPIC_API_KEY
 
# 2. Scrape & Index
python -m skillindex scrape  # Find skills on GitHub
python -m skillindex index   # AI categorization
 
# 3. Explore
python -m skillindex tree                     # Browse hierarchy
python -m skillindex search "testing tools"   # Semantic search
python -m skillindex show pytest-helper       # Skill details
```
 
## 📖 Research Sources
 
### Official Resources
- [Anthropic Skills Repository](https://github.com/anthropics/skills)
- [Agent Skills Specification](https://agentskills.io/home)
- [Claude Code Skills Docs](https://code.claude.com/docs/en/skills)
 
### Existing Implementations
- [OpenSkills](https://github.com/numman-ali/openskills) - Universal CLI loader
- [rscheiwe/open-skills](https://github.com/rscheiwe/open-skills) - Modular framework
- [Awesome Claude Skills](https://github.com/travisvn/awesome-claude-skills) - Curated list
 
### Articles & Analysis
- [Anthropic Engineering Blog](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills)
- [Simon Willison on Skills](https://simonwillison.net/2025/Oct/16/claude-skills/)
- [Claude Skills Deep Dive](https://leehanchung.github.io/blogs/2025/10/26/claude-skills-deep-dive/)
 
## 🗺️ Roadmap
 
### Phase 1: POC (Weeks 1-2) ✅ Planning
- [x] Research existing implementations
- [x] Design architecture
- [ ] Build basic scraper
- [ ] Implement AI categorization
- [ ] Create simple CLI
- [ ] Validate with 20-50 skills
 
### Phase 2: MVP (Weeks 3-6)
- [ ] PostgreSQL + pgvector setup
- [ ] Vector embeddings for semantic search
- [ ] Background task queue
- [ ] REST API
- [ ] Enhanced CLI with install
- [ ] Basic quality scoring
 
### Phase 3: Advanced Features (Weeks 7-12)
- [ ] Web UI with tree visualization
- [ ] Dependency resolution
- [ ] Context-aware recommendations
- [ ] Community features (ratings)
- [ ] Analytics dashboard
 
### Phase 4: Scale & Launch (Weeks 13-16)
- [ ] Performance optimization
- [ ] Comprehensive testing
- [ ] Documentation
- [ ] Public launch
- [ ] Community building
 
## 🎓 Learning Outcomes
 
This project explores:
- **AI-assisted data organization** - Can agents maintain coherent taxonomies?
- **Semantic understanding at scale** - Categorizing 1000+ diverse skills
- **Progressive disclosure** - Loading skills on-demand
- **Developer tools** - Building CLI/API for developer experience
- **Open source ecosystems** - Indexing decentralized repositories
 
## 🤝 Contributing
 
(Coming soon after POC validation)
 
## 📄 License
 
MIT (tentative - to be decided)
 
---
 
**Status**: 📐 Design Phase - [See BRAINSTORM.md for full details](BRAINSTORM.md)